require("dotenv").config();

const crypto = require("crypto");
const path = require("path");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const mongoose = require("mongoose");

const Contact = require("./models/Contact");
const { getTelegramConfigStatus, sendContactTelegramNotification } = require("./services/telegram");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;
let dbConnectionPromise = null;

// Trust Vercel / reverse-proxy headers for accurate client IP rate limiting
app.set("trust proxy", 1);

app.use(
  helmet({
    contentSecurityPolicy: false,
  })
);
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
  const subject = typeof body?.subject === "string" ? body.subject.trim() : "";
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const honeypot = typeof body?.website === "string" ? body.website.trim() : "";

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
    data: { name, email, subject, message },
  };
}

function createSubmissionHash({ email, subject, message }) {
  return crypto
    .createHash("sha256")
    .update(`${email}|${subject.toLowerCase()}|${message}`)
    .digest("hex");
}

async function ensureDatabaseConnected() {
  if (mongoose.connection.readyState === 1) {
    return true;
  }

  const mongoUri = (process.env.MONGODB_URI || "").trim();
  if (!mongoUri) {
    return false;
  }

  if (!dbConnectionPromise) {
    dbConnectionPromise = mongoose
      .connect(mongoUri, {
        serverSelectionTimeoutMS: 5000,
      })
      .then(() => true)
      .catch((err) => {
        console.error("MongoDB connection failed:", err.message);
        dbConnectionPromise = null;
        return false;
      });
  }

  return dbConnectionPromise;
}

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

  const { name, email, subject, message } = validation.data;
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

    // 1. Save to MongoDB first so no enquiry is ever lost if Telegram notification fails
    const contactDoc = await Contact.create({
      name,
      email,
      subject,
      message,
      submissionHash,
      smsNotification: {
        status: "pending",
        provider: "telegram",
      },
    });

    // 2. Trigger Telegram Bot notification and record status independently
    const notifyResult = await sendContactTelegramNotification({ name, email, subject, message });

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

// Serve only safe public portfolio assets
app.use("/frames", express.static(path.join(__dirname, "frames")));
app.get("/", (_req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/index.html", (_req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/style.css", (_req, res) => res.sendFile(path.join(__dirname, "style.css")));
app.get("/script.js", (_req, res) => res.sendFile(path.join(__dirname, "script.js")));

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

