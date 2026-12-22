const crypto = require("crypto");
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const express = require("express");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const mongoose = require("mongoose");

const Contact = require("./models/Contact");
const StudioSettings = require("./models/StudioSettings");
const { ensureDatabaseConnected } = require("./utils/db");
const { normalizeLeadPhone } = require("./utils/phone");
const { getTelegramConfigStatus, sendContactTelegramNotification } = require("./services/telegram");
const { sendAutoThankYouEmail } = require("./services/resendOtp");
const { buildAndSendWeeklyDigest } = require("./services/digest");
const { applyAdminSecurityHeaders } = require("./middleware/adminAuth");
const analyticsRoutes = require("./routes/analytics");
const adminRoutes = require("./routes/admin");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;
const rawDashboardPath = (process.env.ANALYTICS_DASHBOARD_PATH || "/studio-analytics").trim();
const DASHBOARD_PATH = rawDashboardPath.startsWith("/") ? rawDashboardPath : `/${rawDashboardPath}`;

// Trust Vercel / reverse-proxy headers for accurate client IP rate limiting
app.set("trust proxy", 1);

app.use(
  helmet({
    contentSecurityPolicy: false,
  })
);
app.use(cookieParser());
app.use(express.json({ limit: "16kb" }));

// Rate limiter to protect contact endpoint from automated spam bursts
const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({
      ok: false,
      error: "Too many enquiries sent from this connection. Please wait a few minutes and try again.",
    });
  },
});

function validateContactPayload(body) {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const phoneCheck = normalizeLeadPhone(body?.phone);
  const subject = typeof body?.subject === "string" ? body.subject.trim() : "";
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const honeypot = typeof body?.website === "string" ? body.website.trim() : "";
  const source =
    typeof body?.source === "string"
      ? body.source.replace(/[\u0000-\u001F\u007F<>]/g, "").trim().slice(0, 160)
      : "";

  if (honeypot) {
    return { isSpam: true };
  }

  const errors = {};
  if (name.length < 2 || name.length > 100) {
    errors.name = "Please enter your name (2 to 100 characters).";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
    errors.email = "Please enter a valid email address.";
  }
  if (!phoneCheck.valid || !phoneCheck.normalized) {
    errors.phone =
      phoneCheck.error || "Please enter a valid WhatsApp / phone number (10 to 15 digits).";
  }
  if (subject.length < 3 || subject.length > 160) {
    errors.subject = "Please enter a subject (3 to 160 characters).";
  }
  if (message.length < 10 || message.length > 3000) {
    errors.message = "Please enter a message (10 to 3000 characters).";
  }

  if (Object.keys(errors).length > 0) {
    return { errors };
  }

  return {
    data: { name, email, phone: phoneCheck.normalized, subject, message, source },
  };
}

function createSubmissionHash({ email, subject, message }) {
  return crypto
    .createHash("sha256")
    .update(`${email}|${subject.toLowerCase()}|${message}`)
    .digest("hex");
}

app.use("/api/analytics", analyticsRoutes);
app.use("/api/admin", adminRoutes);

app.get("/api/health", async (_req, res) => {
  await ensureDatabaseConnected();
  const telegramCfg = getTelegramConfigStatus();
  res.json({
    ok: true,
    databaseConnected: mongoose.connection.readyState === 1,
    telegramConfigured: telegramCfg.configured,
    missingTelegramKeys: telegramCfg.missing,
  });
});

app.post("/api/contact", contactLimiter, async (req, res) => {
  const validation = validateContactPayload(req.body);

  if (validation.isSpam) {
    return res.status(400).json({
      ok: false,
      error: "Submission rejected.",
    });
  }

  if (validation.errors) {
    return res.status(400).json({
      ok: false,
      error: "Please fix the highlighted fields before submitting.",
      errors: validation.errors,
    });
  }

  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({
      ok: false,
      error: "Database is not connected yet. Configure MONGODB_URI in backend environment variables to enable submissions.",
    });
  }

  const { name, email, phone, subject, message, source } = validation.data;
  const submissionHash = createSubmissionHash({ email, subject, message });

  try {
    const recentDuplicate = await Contact.findOne({
      submissionHash,
      createdAt: { $gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
    }).lean();

    if (recentDuplicate) {
      return res.status(409).json({
        ok: false,
        error: "You already sent this enquiry recently. Please wait a few minutes before resending.",
      });
    }

    const settings = await StudioSettings.findOne({ key: "singleton" }).lean();
    const telegramEnabled = settings ? settings.telegramLeadAlertsEnabled !== false : true;
    const autoThankYou =
      Boolean(settings?.autoThankYouEmailEnabled) &&
      String(process.env.LEAD_EMAIL_REPLIES_ENABLED || "").trim().toLowerCase() === "true";

    // 1. Save to MongoDB first so no enquiry is ever lost if alerts fail
    const contactDoc = await Contact.create({
      name,
      email,
      phone,
      subject,
      message,
      source,
      status: "new",
      submissionHash,
      smsNotification: {
        status: telegramEnabled ? "pending" : "skipped",
        provider: "telegram",
      },
    });

    // 2. Trigger Telegram Bot notification (respecting persistent alert toggle)
    let notifyResult = { ok: true, status: "skipped", requestId: null, error: null };
    if (telegramEnabled) {
      notifyResult = await sendContactTelegramNotification({ name, email, phone, subject, message });
      contactDoc.smsNotification = {
        status: notifyResult.status,
        provider: "telegram",
        requestId: notifyResult.requestId,
        error: notifyResult.error,
        attemptedAt: new Date(),
      };
      await contactDoc.save();

      if (!notifyResult.ok) {
        console.warn(
          `[Telegram] Submission ${contactDoc._id} saved, notification ${notifyResult.status}: ${notifyResult.error}`
        );
      }
    }

    // 3. Optional non-blocking Auto Thank-You Email (only when BOTH DB toggle and env gate are true)
    if (autoThankYou) {
      sendAutoThankYouEmail({ toEmail: email, visitorName: name, subject }).catch(() => {});
    }

    return res.status(201).json({
      ok: true,
      message: "Thank you! Your message has been received.",
      submissionId: contactDoc._id,
      notificationStatus: notifyResult.status,
    });
  } catch (err) {
    console.error("[Contact API] Error:", err);
    return res.status(500).json({
      ok: false,
      error: "Unable to save your enquiry right now. Please try again later.",
    });
  }
});

app.get("/api/cron/weekly-digest", async (req, res) => {
  applyAdminSecurityHeaders(res);
  const cronSecret = (process.env.CRON_SECRET || "").trim();
  if (!cronSecret) {
    return res.status(500).json({ ok: false, error: "Cron secret not configured." });
  }

  const authHeader = String(req.headers.authorization || "");
  const provided = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!provided) {
    return res.status(401).json({ ok: false, error: "Unauthorized." });
  }

  const expectedDigest = crypto.createHash("sha256").update(cronSecret).digest();
  const providedDigest = crypto.createHash("sha256").update(provided).digest();
  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    return res.status(401).json({ ok: false, error: "Unauthorized." });
  }

  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  try {
    const result = await buildAndSendWeeklyDigest();
    if (!result.ok) {
      return res.status(result.notConfigured ? 500 : 502).json({
        ok: false,
        error: result.error || "Digest failed.",
      });
    }
    return res.status(200).json({ ok: true, sent: true });
  } catch (err) {
    console.error("[Cron Digest] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Digest failed." });
  }
});

// Serve public assets from ../public and ../frontend
const publicDir = path.resolve(__dirname, "../public");
const frontendDir = path.resolve(__dirname, "../frontend");

// Private unlisted admin analytics route (never linked in public HTML or sitemap)
app.get(DASHBOARD_PATH, (_req, res) => {
  applyAdminSecurityHeaders(res);
  res.sendFile(path.join(frontendDir, "studio-analytics.html"));
});

app.use((req, res, next) => {
  if (req.path === "/studio-analytics.html") {
    return res.status(404).end();
  }
  return next();
});

app.use(express.static(publicDir));
app.use(express.static(frontendDir));
app.get("/", (_req, res) => res.sendFile(path.join(frontendDir, "index.html")));

async function startServer() {
  const connected = await ensureDatabaseConnected();
  if (connected) {
    console.log("Connected to MongoDB.");
  } else if (!(process.env.MONGODB_URI || "").trim()) {
    console.warn("MONGODB_URI is not set in .env — running without database connection.");
  }

  app.listen(PORT, "127.0.0.1", () => {
    console.log(`Portfolio server running at http://localhost:${PORT}`);
  });
}

if (require.main === module) {
  startServer();
}

module.exports = app;

