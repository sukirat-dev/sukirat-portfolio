const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const rateLimit = require("express-rate-limit");

const Contact = require("../models/Contact");
const AnalyticsEvent = require("../models/AnalyticsEvent");
const AnalyticsSession = require("../models/AnalyticsSession");
const AdminAuthAttempt = require("../models/AdminAuthAttempt");
const AdminOtpChallenge = require("../models/AdminOtpChallenge");
const AdminAuditLog = require("../models/AdminAuditLog");
const AdminSecurityState = require("../models/AdminSecurityState");
const AdminSession = require("../models/AdminSession");
const StudioSettings = require("../models/StudioSettings");
const { ensureDatabaseConnected } = require("../utils/db");
const { getClientIp, hashDailyIp } = require("../utils/ipHash");
const { parseUserAgent } = require("../utils/userAgent");
const { normalizeLeadPhone } = require("../utils/phone");
const { getResendConfig, sendAdminOtpEmail, sendLeadReplyEmail } = require("../services/resendOtp");
const { recordAuditLog } = require("../services/auditLog");
const { checkAllowlistedUptime, getCachedUptimeSummary } = require("../services/uptime");
const { buildAndSendWeeklyDigest } = require("../services/digest");
const {
  ADMIN_COOKIE_NAME,
  getAdminConfig,
  isOtpEnforced,
  requireAdminSecurityHeaders,
  requireSameOriginCsrf,
  requireAdminAuth,
} = require("../middleware/adminAuth");

const router = express.Router();

const MAX_LOGIN_ATTEMPTS = 5;
const LOCK_WINDOW_MS = 15 * 60 * 1000;
const TOKEN_TTL_SECONDS = 12 * 60 * 60;
const OTP_TTL_MS = 5 * 60 * 1000;
const CHALLENGE_TTL_MS = 15 * 60 * 1000;
const OTP_COOLDOWN_MS = 45 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_MAX_RESENDS = 3;
const OTP_SEND_WINDOW_MS = 15 * 60 * 1000;
const OTP_MAX_CHALLENGES_PER_WINDOW = 5;
const DUMMY_BCRYPT_HASH = "$2a$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234";

const REFERRER_ORDER = ["LinkedIn", "GitHub", "Direct", "Instagram", "Google Search", "Other"];
const PROJECT_NAMES = ["Rudra Dance School", "Sodhi Growth Hub", "LifeDrop"];
const PROJECT_META = {
  "Rudra Dance School": {
    id: "rudra",
    liveUrl: "https://rudra-dance-school.vercel.app/",
    githubUrl: "https://github.com/sukirat-dev/RUDRA-DANCE-SCHOOL-",
  },
  "Sodhi Growth Hub": {
    id: "sodhi",
    liveUrl: "https://sodhi-growth-hub.vercel.app/",
    githubUrl: "https://github.com/sukirat-dev/sodhi-growth-hub-",
  },
  LifeDrop: {
    id: "lifedrop",
    liveUrl: "https://life-drop-blood-donation-system.vercel.app/",
    githubUrl: "https://github.com/sukirat-dev/LifeDrop-Blood-Donation-System",
  },
};
const SECTION_ORDER = ["home", "about", "skills", "projects", "journey", "certifications", "contact"];
const ALLOWED_LEAD_STATUSES = new Set(["new", "replied", "in_discussion", "closed"]);

const replyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({ ok: false, error: "Too many email replies sent this hour." });
  },
});

router.use(requireAdminSecurityHeaders);

function getAttemptKey(ip, email) {
  return crypto
    .createHash("sha256")
    .update(`${ip}|${email}`)
    .digest("hex");
}

function getOtpSendThrottleKey(email) {
  return crypto
    .createHash("sha256")
    .update(`otp_send|${email}`)
    .digest("hex");
}

function computeOtpHash(challengeId, otp, jwtSecret) {
  return crypto
    .createHmac("sha256", jwtSecret)
    .update(`${challengeId}:${otp}`)
    .digest("hex");
}

function maskEmail(email) {
  const parts = String(email || "").split("@");
  if (parts.length !== 2) return "***";
  const [local, domain] = parts;
  if (local.length <= 1) return `*@${domain}`;
  if (local.length === 2) return `${local[0]}*@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

async function issueAdminSessionCookie(req, res, cfg) {
  const jti = crypto.randomBytes(16).toString("hex");
  const secState = await AdminSecurityState.findOneAndUpdate(
    { key: "singleton" },
    { $setOnInsert: { key: "singleton", tokenVersion: 1, updatedAt: new Date() } },
    { upsert: true, new: true }
  );
  const tv = secState?.tokenVersion || 1;
  const uaInfo = parseUserAgent(req?.headers?.["user-agent"] || "");
  const ipHash = hashDailyIp(getClientIp(req));
  const now = new Date();

  await AdminSession.create({
    jti,
    email: cfg.email,
    device: uaInfo.deviceType,
    browser: uaInfo.label,
    ipHashPrefix: ipHash.slice(0, 12),
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + TOKEN_TTL_SECONDS * 1000),
  });

  const token = jwt.sign(
    { role: "admin", email: cfg.email, jti, tv },
    cfg.jwtSecret,
    { algorithm: "HS256", expiresIn: TOKEN_TTL_SECONDS }
  );

  res.cookie(ADMIN_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isSecureCookie(req),
    sameSite: "strict",
    path: "/",
    maxAge: TOKEN_TTL_SECONDS * 1000,
  });
}

function logOtpConfigMissingDiagnostics(routeContext) {
  const rawKey = (process.env.RESEND_API_KEY || "").trim();
  const rawFrom = (process.env.OTP_FROM_EMAIL || "").trim();
  console.error("[Admin OTP Config Missing]", {
    route: routeContext,
    hasResendKey: Boolean(rawKey),
    startsWithRe: rawKey.startsWith("re_"),
    keyLen: rawKey.length,
    hasFromEmail: Boolean(rawFrom),
    otpEnabled: String(process.env.ADMIN_OTP_ENABLED || ""),
  });
}

function isSecureCookie(req) {
  if (process.env.NODE_ENV === "production") return true;
  if (req.secure) return true;
  return String(req.headers["x-forwarded-proto"] || "").toLowerCase() === "https";
}

function getRangeWindows(rangeParam) {
  const now = new Date();
  if (rangeParam === "7d") {
    const start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const prevStart = new Date(start.getTime() - 7 * 24 * 60 * 60 * 1000);
    return { range: "7d", start, end: now, prevStart, prevEnd: start };
  }
  if (rangeParam === "all") {
    return { range: "all", start: null, end: now, prevStart: null, prevEnd: null };
  }
  const start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const prevStart = new Date(start.getTime() - 30 * 24 * 60 * 60 * 1000);
  return { range: "30d", start, end: now, prevStart, prevEnd: start };
}

function calcPercentChange(current, previous) {
  if (previous === null || previous === undefined) return null;
  if (previous === 0) {
    return current === 0 ? 0 : 100;
  }
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildSearchFilter(q) {
  const query = typeof q === "string" ? q.trim().slice(0, 80) : "";
  if (!query) return null;
  const rx = new RegExp(escapeRegex(query), "i");
  return {
    $or: [
      { "location.label": rx },
      { referrerSource: rx },
      { "device.label": rx },
      { path: rx },
      { projectName: rx },
    ],
  };
}

// POST /api/admin/login
router.post("/login", requireSameOriginCsrf, async (req, res) => {
  const cfg = getAdminConfig();
  if (!cfg.configured) {
    return res.status(503).json({
      ok: false,
      error: "Admin authentication is not configured.",
    });
  }

  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({
      ok: false,
      error: "Database unavailable.",
    });
  }

  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";

  if (!email || !password) {
    return res.status(401).json({
      ok: false,
      error: "Invalid credentials",
    });
  }

  const ip = getClientIp(req);
  const attemptKey = getAttemptKey(ip, email);
  const now = new Date();

  try {
    const existingAttempt = await AdminAuthAttempt.findOne({ key: attemptKey });
    if (existingAttempt?.lockedUntil && existingAttempt.lockedUntil > now) {
      return res.status(429).json({
        ok: false,
        error: "Too many failed attempts. Please try again later.",
      });
    }

    const emailMatches = email === cfg.email;
    const hashToCompare = emailMatches ? cfg.passwordHash : DUMMY_BCRYPT_HASH;
    const passwordValid = await bcrypt.compare(password, hashToCompare);

    if (!emailMatches || !passwordValid) {
      let nextAttempts = 1;
      let firstAttemptAt = now;
      if (existingAttempt && now.getTime() - existingAttempt.firstAttemptAt.getTime() < LOCK_WINDOW_MS) {
        nextAttempts = existingAttempt.attempts + 1;
        firstAttemptAt = existingAttempt.firstAttemptAt;
      }

      const lockedUntil = nextAttempts >= MAX_LOGIN_ATTEMPTS ? new Date(now.getTime() + LOCK_WINDOW_MS) : null;
      const expiresAt = new Date(now.getTime() + LOCK_WINDOW_MS);

      await AdminAuthAttempt.findOneAndUpdate(
        { key: attemptKey },
        {
          $set: {
            attempts: nextAttempts,
            firstAttemptAt,
            lockedUntil,
            expiresAt,
          },
        },
        { upsert: true }
      );

      if (lockedUntil) {
        await recordAuditLog({ action: "wrong_password", req, detail: "Rate lock triggered" });
        return res.status(429).json({
          ok: false,
          error: "Too many failed attempts. Please try again later.",
        });
      }

      await recordAuditLog({ action: "wrong_password", req, detail: `Attempt ${nextAttempts}` });
      return res.status(401).json({
        ok: false,
        error: "Invalid credentials",
      });
    }

    // Password verified — clear failed password attempts
    await AdminAuthAttempt.deleteOne({ key: attemptKey });

    // Allow skipping OTP ONLY when explicitly disabled outside production
    if (!isOtpEnforced()) {
      await issueAdminSessionCookie(req, res, cfg);
      await recordAuditLog({ action: "login_success", req, detail: "Direct dev login" });
      return res.status(200).json({
        ok: true,
        authenticated: true,
        email: cfg.email,
      });
    }

    // Fail closed if Resend API key is missing
    if (!getResendConfig().configured) {
      logOtpConfigMissingDiagnostics("POST /api/admin/login");
      return res.status(500).json({
        ok: false,
        error: "Email OTP service is not configured.",
      });
    }

    // Throttle OTP challenge creation per email to protect Resend quota
    const sendKey = getOtpSendThrottleKey(cfg.email);
    const sendThrottle = await AdminAuthAttempt.findOne({ key: sendKey });
    const inSendWindow =
      sendThrottle && now.getTime() - sendThrottle.firstAttemptAt.getTime() < OTP_SEND_WINDOW_MS;

    if (inSendWindow && sendThrottle.attempts >= OTP_MAX_CHALLENGES_PER_WINDOW) {
      return res.status(429).json({
        ok: false,
        error: "Too many verification emails requested. Please wait 15 minutes and try again.",
      });
    }

    const challengeId = crypto.randomBytes(24).toString("hex");
    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = computeOtpHash(challengeId, otp, cfg.jwtSecret);

    // Send OTP via Resend FIRST so failed delivery never leaves a dead challenge
    const sendResult = await sendAdminOtpEmail({
      toEmail: cfg.email,
      otp,
      expiresMinutes: 5,
    });

    if (!sendResult.ok) {
      if (sendResult.notConfigured) {
        logOtpConfigMissingDiagnostics("POST /api/admin/login (sendResult)");
        return res.status(500).json({
          ok: false,
          error: "Email OTP service is not configured.",
        });
      }
      return res.status(502).json({
        ok: false,
        error: "Unable to send verification code. Please check your email configuration and try again.",
      });
    }

    const sentAt = new Date();
    const nextSendCount = inSendWindow ? sendThrottle.attempts + 1 : 1;
    const firstSendAt = inSendWindow ? sendThrottle.firstAttemptAt : sentAt;

    await AdminAuthAttempt.findOneAndUpdate(
      { key: sendKey },
      {
        $set: {
          attempts: nextSendCount,
          firstAttemptAt: firstSendAt,
          lockedUntil: null,
          expiresAt: new Date(firstSendAt.getTime() + OTP_SEND_WINDOW_MS),
        },
      },
      { upsert: true }
    );

    // Remove older active challenges for this admin email before persisting the new one
    await AdminOtpChallenge.deleteMany({ email: cfg.email });

    await AdminOtpChallenge.create({
      challengeId,
      email: cfg.email,
      otpHash,
      otpExpiresAt: new Date(sentAt.getTime() + OTP_TTL_MS),
      challengeExpiresAt: new Date(sentAt.getTime() + CHALLENGE_TTL_MS),
      attempts: 0,
      resendCount: 0,
      lastSentAt: sentAt,
      ipHash: hashDailyIp(ip),
    });

    return res.status(200).json({
      ok: true,
      requiresOtp: true,
      challengeId,
      maskedEmail: maskEmail(cfg.email),
      expiresInSeconds: 300,
      resendCooldownSeconds: 45,
      resendsRemaining: OTP_MAX_RESENDS,
    });
  } catch (err) {
    console.error("[Admin Login] Error:", err.message);
    return res.status(500).json({
      ok: false,
      error: "Authentication failed.",
    });
  }
});

// POST /api/admin/login/verify-otp
router.post("/login/verify-otp", requireSameOriginCsrf, async (req, res) => {
  const cfg = getAdminConfig();
  if (!cfg.configured) {
    return res.status(503).json({
      ok: false,
      error: "Admin authentication is not configured.",
    });
  }

  if (isOtpEnforced() && !getResendConfig().configured) {
    logOtpConfigMissingDiagnostics("POST /api/admin/login/verify-otp");
    return res.status(500).json({
      ok: false,
      error: "Email OTP service is not configured.",
    });
  }

  const challengeId = typeof req.body?.challengeId === "string" ? req.body.challengeId.trim() : "";
  const otp = typeof req.body?.otp === "string" ? req.body.otp.trim() : "";

  if (!/^[a-f0-9]{48}$/.test(challengeId)) {
    return res.status(400).json({
      ok: false,
      error: "Invalid verification session. Please sign in again.",
      code: "CHALLENGE_EXPIRED",
    });
  }

  if (!/^\d{6}$/.test(otp)) {
    return res.status(400).json({
      ok: false,
      error: "Please enter a valid 6-digit verification code.",
    });
  }

  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({
      ok: false,
      error: "Database unavailable.",
    });
  }

  const now = new Date();

  try {
    const challenge = await AdminOtpChallenge.findOne({
      challengeId,
      email: cfg.email,
    });

    if (!challenge || challenge.challengeExpiresAt <= now) {
      if (challenge) {
        await AdminOtpChallenge.deleteOne({ _id: challenge._id });
      }
      return res.status(401).json({
        ok: false,
        error: "Verification session expired. Please sign in again.",
        code: "CHALLENGE_EXPIRED",
      });
    }

    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      await AdminOtpChallenge.deleteOne({ _id: challenge._id });
      return res.status(429).json({
        ok: false,
        error: "Too many incorrect codes. Please sign in again.",
        code: "MAX_ATTEMPTS",
      });
    }

    if (challenge.otpExpiresAt <= now) {
      return res.status(401).json({
        ok: false,
        error: "Code expired. Click Resend OTP to get a new code.",
        code: "OTP_EXPIRED",
      });
    }

    const expectedHex = computeOtpHash(challengeId, otp, cfg.jwtSecret);
    const storedBuf = Buffer.from(String(challenge.otpHash || ""), "hex");
    const expectedBuf = Buffer.from(expectedHex, "hex");
    const isMatch =
      storedBuf.length > 0 &&
      storedBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(storedBuf, expectedBuf);

    if (!isMatch) {
      const updated = await AdminOtpChallenge.findOneAndUpdate(
        { _id: challenge._id },
        { $inc: { attempts: 1 } },
        { new: true }
      );

      if (!updated || updated.attempts >= OTP_MAX_ATTEMPTS) {
        await AdminOtpChallenge.deleteOne({ _id: challenge._id });
        await recordAuditLog({ action: "wrong_otp", req, detail: "Max OTP attempts reached" });
        return res.status(429).json({
          ok: false,
          error: "Too many incorrect codes. Please sign in again.",
          code: "MAX_ATTEMPTS",
        });
      }

      await recordAuditLog({ action: "wrong_otp", req, detail: `Attempt ${updated.attempts}` });
      const remainingAttempts = OTP_MAX_ATTEMPTS - updated.attempts;
      return res.status(401).json({
        ok: false,
        error: `Incorrect verification code. ${remainingAttempts} attempt${remainingAttempts === 1 ? "" : "s"} remaining.`,
        remainingAttempts,
      });
    }

    // Atomically consume the challenge so the code can never be replayed
    const consumed = await AdminOtpChallenge.findOneAndDelete({
      challengeId,
      email: cfg.email,
      otpExpiresAt: { $gt: now },
      challengeExpiresAt: { $gt: now },
      attempts: { $lt: OTP_MAX_ATTEMPTS },
    });

    if (!consumed) {
      return res.status(401).json({
        ok: false,
        error: "Verification session expired or already used. Please sign in again.",
        code: "CHALLENGE_EXPIRED",
      });
    }

    await issueAdminSessionCookie(req, res, cfg);
    await recordAuditLog({ action: "login_success", req, detail: "Verified via 2FA Email OTP" });

    return res.status(200).json({
      ok: true,
      authenticated: true,
      email: cfg.email,
    });
  } catch (err) {
    console.error("[Admin Verify OTP] Error:", err.message);
    return res.status(500).json({
      ok: false,
      error: "Verification failed.",
    });
  }
});

// POST /api/admin/login/resend-otp
router.post("/login/resend-otp", requireSameOriginCsrf, async (req, res) => {
  const cfg = getAdminConfig();
  if (!cfg.configured) {
    return res.status(503).json({
      ok: false,
      error: "Admin authentication is not configured.",
    });
  }

  if (isOtpEnforced() && !getResendConfig().configured) {
    logOtpConfigMissingDiagnostics("POST /api/admin/login/resend-otp");
    return res.status(500).json({
      ok: false,
      error: "Email OTP service is not configured.",
    });
  }

  const challengeId = typeof req.body?.challengeId === "string" ? req.body.challengeId.trim() : "";
  if (!/^[a-f0-9]{48}$/.test(challengeId)) {
    return res.status(400).json({
      ok: false,
      error: "Invalid verification session. Please sign in again.",
      code: "CHALLENGE_EXPIRED",
    });
  }

  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({
      ok: false,
      error: "Database unavailable.",
    });
  }

  const now = new Date();

  try {
    const challenge = await AdminOtpChallenge.findOne({
      challengeId,
      email: cfg.email,
    });

    if (!challenge || challenge.challengeExpiresAt <= now) {
      if (challenge) {
        await AdminOtpChallenge.deleteOne({ _id: challenge._id });
      }
      return res.status(401).json({
        ok: false,
        error: "Verification session expired. Please sign in again.",
        code: "CHALLENGE_EXPIRED",
      });
    }

    if (challenge.resendCount >= OTP_MAX_RESENDS) {
      await AdminOtpChallenge.deleteOne({ _id: challenge._id });
      return res.status(429).json({
        ok: false,
        error: "Maximum resend limit reached. Please sign in again.",
        code: "MAX_RESENDS",
      });
    }

    const elapsedMs = now.getTime() - challenge.lastSentAt.getTime();
    if (elapsedMs < OTP_COOLDOWN_MS) {
      const retryAfterSeconds = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - elapsedMs) / 1000));
      return res.status(429).json({
        ok: false,
        error: `Please wait ${retryAfterSeconds}s before requesting another code.`,
        retryAfterSeconds,
      });
    }

    const newOtp = crypto.randomInt(100000, 1000000).toString();
    const newOtpHash = computeOtpHash(challenge.challengeId, newOtp, cfg.jwtSecret);

    // Send first; only update challenge & increment resendCount after 2xx from Resend
    const sendResult = await sendAdminOtpEmail({
      toEmail: cfg.email,
      otp: newOtp,
      expiresMinutes: 5,
    });

    if (!sendResult.ok) {
      if (sendResult.notConfigured) {
        logOtpConfigMissingDiagnostics("POST /api/admin/login/resend-otp (sendResult)");
        return res.status(500).json({
          ok: false,
          error: "Email OTP service is not configured.",
        });
      }
      return res.status(502).json({
        ok: false,
        error: "Unable to send verification email right now. Please try again shortly.",
      });
    }

    const sentAt = new Date();
    const updated = await AdminOtpChallenge.findOneAndUpdate(
      { _id: challenge._id, resendCount: { $lt: OTP_MAX_RESENDS } },
      {
        $set: {
          otpHash: newOtpHash,
          otpExpiresAt: new Date(sentAt.getTime() + OTP_TTL_MS),
          lastSentAt: sentAt,
          attempts: 0,
        },
        $inc: { resendCount: 1 },
      },
      { new: true }
    );

    if (!updated) {
      return res.status(429).json({
        ok: false,
        error: "Maximum resend limit reached. Please sign in again.",
        code: "MAX_RESENDS",
      });
    }

    await recordAuditLog({
      action: "otp_resent",
      req,
      detail: `Resend ${updated.resendCount} of ${OTP_MAX_RESENDS}`,
    });

    return res.status(200).json({
      ok: true,
      maskedEmail: maskEmail(cfg.email),
      expiresInSeconds: 300,
      resendCooldownSeconds: 45,
      resendsRemaining: Math.max(0, OTP_MAX_RESENDS - updated.resendCount),
    });
  } catch (err) {
    console.error("[Admin Resend OTP] Error:", err.message);
    return res.status(500).json({
      ok: false,
      error: "Unable to resend verification code.",
    });
  }
});

// POST /api/admin/logout
router.post("/logout", requireSameOriginCsrf, async (req, res) => {
  const cfg = getAdminConfig();
  const token = req.cookies?.[ADMIN_COOKIE_NAME];
  if (token && cfg.jwtSecret) {
    try {
      const payload = jwt.verify(token, cfg.jwtSecret, { algorithms: ["HS256"] });
      if (payload?.jti) {
        await AdminSession.deleteOne({ jti: payload.jti });
      }
      await recordAuditLog({ action: "logout", req, detail: "Signed out current session" });
    } catch (_) {
      // Ignore expired/invalid token on logout
    }
  }

  res.clearCookie(ADMIN_COOKIE_NAME, {
    httpOnly: true,
    secure: isSecureCookie(req),
    sameSite: "strict",
    path: "/",
  });
  return res.status(200).json({ ok: true, authenticated: false });
});

// GET /api/admin/me
router.get("/me", requireAdminAuth, async (req, res) => {
  let unreadLeadsCount = 0;
  try {
    unreadLeadsCount = await Contact.countDocuments({
      $or: [{ status: "new" }, { status: { $exists: false }, read: false }],
    });
  } catch (_) {
    unreadLeadsCount = 0;
  }

  return res.status(200).json({
    ok: true,
    authenticated: true,
    email: req.admin.email,
    unreadLeadsCount,
  });
});

function formatActivityAction(ev) {
  switch (ev.eventType) {
    case "project_click":
      return `Clicked ${ev.projectName || "project"} (${ev.clickTarget === "github" ? "GitHub" : "Live Demo"})`;
    case "whatsapp_click":
      return "Opened WhatsApp chat";
    case "contact_submit":
    case "form_submit":
      return "Submitted contact form";
    case "form_start":
      return "Started contact form";
    case "cv_click":
    case "resume_download":
      return ev.clickTarget === "cv_view" ? "Viewed CV PDF" : "Downloaded CV";
    case "section_view":
      return `Viewed ${ev.sectionId || "section"} section`;
    case "scroll_depth":
      return `Scrolled to ${ev.scrollMilestone || 0}%`;
    default:
      return `Visited ${ev.path || "/"}`;
  }
}

// GET /api/admin/overview
router.get("/overview", requireAdminAuth, async (req, res) => {
  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  const { range, start, end, prevStart, prevEnd } = getRangeWindows(req.query.range);
  const searchFilter = buildSearchFilter(req.query.q);

  const dateFilter = start ? { createdAt: { $gte: start, $lte: end } } : {};
  const prevDateFilter = prevStart ? { createdAt: { $gte: prevStart, $lt: prevEnd } } : null;
  const activeCutoff = new Date(Date.now() - 5 * 60 * 1000);

  try {
    const [
      onlineCount,
      totalPageviews,
      uniqueVisitorHashes,
      projectClicks,
      whatsappClicks,
      contactLeadsCount,
      unreadLeadsCount,
      prevPageviews,
      prevUniqueHashes,
      prevProjectClicks,
      prevWhatsappClicks,
      prevContactLeads,
      dailyAgg,
      referrerAgg,
      recentEvents,
      recentActivityEvents,
      projectClickAgg,
      whatsappTotalClicks,
    ] = await Promise.all([
      AnalyticsSession.countDocuments({ lastSeenAt: { $gte: activeCutoff } }),
      AnalyticsEvent.countDocuments({ ...dateFilter, eventType: "pageview" }),
      AnalyticsEvent.distinct("visitorHash", { ...dateFilter, eventType: "pageview" }),
      AnalyticsEvent.countDocuments({ ...dateFilter, eventType: "project_click" }),
      AnalyticsEvent.countDocuments({ ...dateFilter, eventType: "whatsapp_click" }),
      Contact.countDocuments(dateFilter),
      Contact.countDocuments({
        $or: [{ status: "new" }, { status: { $exists: false }, read: false }],
      }),
      prevDateFilter ? AnalyticsEvent.countDocuments({ ...prevDateFilter, eventType: "pageview" }) : null,
      prevDateFilter ? AnalyticsEvent.distinct("visitorHash", { ...prevDateFilter, eventType: "pageview" }) : null,
      prevDateFilter ? AnalyticsEvent.countDocuments({ ...prevDateFilter, eventType: "project_click" }) : null,
      prevDateFilter ? AnalyticsEvent.countDocuments({ ...prevDateFilter, eventType: "whatsapp_click" }) : null,
      prevDateFilter ? Contact.countDocuments(prevDateFilter) : null,
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "pageview" } },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
            pageviews: { $sum: 1 },
            visitorsSet: { $addToSet: "$visitorHash" },
          },
        },
        {
          $project: {
            _id: 0,
            date: "$_id",
            pageviews: 1,
            visitors: { $size: "$visitorsSet" },
          },
        },
        { $sort: { date: 1 } },
      ]),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "pageview" } },
        { $group: { _id: "$referrerSource", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
      AnalyticsEvent.find({
        ...dateFilter,
        eventType: "pageview",
        ...(searchFilter || {}),
      })
        .sort({ createdAt: -1 })
        .limit(20)
        .select("location device referrerSource path createdAt")
        .lean(),
      AnalyticsEvent.find({
        ...dateFilter,
        eventType: { $in: ["pageview", "project_click", "whatsapp_click", "contact_submit", "form_submit", "cv_click", "resume_download", "section_view"] },
        ...(searchFilter || {}),
      })
        .sort({ createdAt: -1 })
        .limit(12)
        .select("eventType location device projectName clickTarget sectionId scrollMilestone path createdAt")
        .lean(),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "project_click" } },
        { $group: { _id: "$projectName", count: { $sum: 1 } } },
      ]),
      AnalyticsEvent.countDocuments({ ...dateFilter, eventType: "whatsapp_click" }),
    ]);

    const uniqueVisitors = uniqueVisitorHashes.length;
    const contactAndWhatsapp = whatsappClicks + contactLeadsCount;
    const prevUnique = prevUniqueHashes ? prevUniqueHashes.length : null;
    const prevContactAndWa =
      prevWhatsappClicks !== null && prevContactLeads !== null ? prevWhatsappClicks + prevContactLeads : null;

    const dailyMap = new Map(dailyAgg.map((d) => [d.date, d]));
    const series = [];
    let seriesStart = start;
    if (!seriesStart) {
      if (dailyAgg.length > 0) {
        seriesStart = new Date(`${dailyAgg[0].date}T00:00:00.000Z`);
      } else {
        seriesStart = new Date(end.getTime() - 29 * 24 * 60 * 60 * 1000);
      }
    }
    const cursor = new Date(Date.UTC(seriesStart.getUTCFullYear(), seriesStart.getUTCMonth(), seriesStart.getUTCDate()));
    const endDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
    while (cursor <= endDay) {
      const key = cursor.toISOString().slice(0, 10);
      const found = dailyMap.get(key);
      series.push({
        date: key,
        pageviews: found ? found.pageviews : 0,
        visitors: found ? found.visitors : 0,
      });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    const refMap = new Map(referrerAgg.map((r) => [r._id || "Other", r.count]));
    const totalRefCount = Array.from(refMap.values()).reduce((sum, n) => sum + n, 0);
    const topReferrers = REFERRER_ORDER.map((source) => {
      const count = refMap.get(source) || 0;
      const percentage = totalRefCount > 0 ? Number(((count / totalRefCount) * 100).toFixed(1)) : 0;
      return { source, count, percentage };
    }).sort((a, b) => b.count - a.count);

    const projMap = new Map(projectClickAgg.map((p) => [p._id, p.count]));
    const clicksBreakdown = [
      { label: "Rudra Dance School", count: projMap.get("Rudra Dance School") || 0 },
      { label: "Sodhi Growth Hub", count: projMap.get("Sodhi Growth Hub") || 0 },
      { label: "LifeDrop", count: projMap.get("LifeDrop") || 0 },
      { label: "WhatsApp Button", count: whatsappTotalClicks },
      { label: "Contact Form", count: contactLeadsCount },
    ];

    const cachedUptime = getCachedUptimeSummary();
    const uptimeByName = new Map((cachedUptime?.sites || []).map((s) => [s.name, s]));
    const projectsHealth = PROJECT_NAMES.map((name) => {
      const hit = uptimeByName.get(name);
      return {
        name,
        clicks: projMap.get(name) || 0,
        status: hit?.status || "unchecked",
        latencyMs: hit?.latencyMs || null,
        httpCode: hit?.httpCode || null,
      };
    });

    return res.status(200).json({
      ok: true,
      range,
      onlineCount,
      unreadLeadsCount,
      kpis: {
        totalVisitors: totalPageviews,
        uniqueVisitors,
        projectClicks,
        contactAndWhatsapp,
        changes: {
          totalVisitors: calcPercentChange(totalPageviews, prevPageviews),
          uniqueVisitors: calcPercentChange(uniqueVisitors, prevUnique),
          projectClicks: calcPercentChange(projectClicks, prevProjectClicks),
          contactAndWhatsapp: calcPercentChange(contactAndWhatsapp, prevContactAndWa),
        },
        isNew: {
          totalVisitors: prevPageviews === 0 && totalPageviews > 0,
          uniqueVisitors: prevUnique === 0 && uniqueVisitors > 0,
          projectClicks: prevProjectClicks === 0 && projectClicks > 0,
          contactAndWhatsapp: prevContactAndWa === 0 && contactAndWhatsapp > 0,
        },
      },
      series,
      topReferrers,
      recentVisitors: recentEvents.map((ev) => ({
        location: ev.location?.label || "Unknown",
        source: ev.referrerSource || "Direct",
        device: ev.device?.label || "Other",
        path: ev.path || "/",
        createdAt: ev.createdAt,
      })),
      recentActivity: recentActivityEvents.map((ev) => ({
        location: ev.location?.label || "Unknown",
        deviceType: ev.device?.deviceType || "Desktop",
        actionText: formatActivityAction(ev),
        createdAt: ev.createdAt,
      })),
      projectsHealth,
      clicksBreakdown,
    });
  } catch (err) {
    console.error("[Admin Overview] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to load overview." });
  }
});

// GET /api/admin/live
router.get("/live", requireAdminAuth, async (req, res) => {
  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  const activeCutoff = new Date(Date.now() - 5 * 60 * 1000);
  const timelineCutoff = new Date(Date.now() - 60 * 60 * 1000);
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
  const filter = { lastSeenAt: { $gte: activeCutoff } };
  if (q) {
    const rx = new RegExp(escapeRegex(q), "i");
    filter.$or = [
      { "location.label": rx },
      { referrerSource: rx },
      { "device.label": rx },
      { currentPath: rx },
    ];
  }

  try {
    const [sessions, recentTimeline] = await Promise.all([
      AnalyticsSession.find(filter)
        .sort({ lastSeenAt: -1 })
        .limit(100)
        .select("location referrerSource device currentPath lastSeenAt startedAt")
        .lean(),
      AnalyticsEvent.find({ createdAt: { $gte: timelineCutoff } })
        .sort({ createdAt: -1 })
        .limit(20)
        .select("eventType location device referrerSource projectName clickTarget sectionId scrollMilestone path createdAt")
        .lean(),
    ]);

    return res.status(200).json({
      ok: true,
      onlineCount: sessions.length,
      sessions: sessions.map((s) => ({
        location: s.location?.label || "Unknown",
        source: s.referrerSource || "Direct",
        device: s.device?.label || "Other",
        deviceType: s.device?.deviceType || "Desktop",
        path: s.currentPath || "/",
        lastSeenAt: s.lastSeenAt,
        startedAt: s.startedAt,
      })),
      timeline: recentTimeline.map((ev) => ({
        location: ev.location?.label || "Unknown",
        source: ev.referrerSource || "Direct",
        device: ev.device?.label || "Other",
        actionText: formatActivityAction(ev),
        createdAt: ev.createdAt,
      })),
    });
  } catch (err) {
    console.error("[Admin Live] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to load live visitors." });
  }
});

// GET /api/admin/funnel
router.get("/funnel", requireAdminAuth, async (req, res) => {
  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  const { range, start, end } = getRangeWindows(req.query.range);
  const dateFilter = start ? { createdAt: { $gte: start, $lte: end } } : {};

  try {
    const [
      visitSessions,
      projectsViewSessions,
      demoGithubSessions,
      waOrFormStartSessions,
      formSubmitSessions,
      contactSubmittedCount,
      scrollAgg,
      sectionViewAgg,
      sectionDwellAgg,
      deviceTypeAgg,
      browserAgg,
      osAgg,
      locationAgg,
      resumeCounts,
      lcpValues,
    ] = await Promise.all([
      AnalyticsEvent.distinct("sessionId", { ...dateFilter, eventType: "pageview" }),
      AnalyticsEvent.distinct("sessionId", {
        ...dateFilter,
        $or: [
          { eventType: "section_view", sectionId: "projects" },
          { eventType: "project_click" },
        ],
      }),
      AnalyticsEvent.distinct("sessionId", { ...dateFilter, eventType: "project_click" }),
      AnalyticsEvent.distinct("sessionId", {
        ...dateFilter,
        eventType: { $in: ["whatsapp_click", "form_start"] },
      }),
      AnalyticsEvent.distinct("sessionId", {
        ...dateFilter,
        eventType: { $in: ["form_submit", "contact_submit"] },
      }),
      Contact.countDocuments(dateFilter),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "scroll_depth" } },
        { $group: { _id: "$scrollMilestone", sessions: { $addToSet: "$sessionId" } } },
        { $project: { _id: 0, milestone: "$_id", count: { $size: "$sessions" } } },
      ]),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "section_view", sectionId: { $ne: "" } } },
        { $group: { _id: "$sectionId", views: { $sum: 1 }, sessions: { $addToSet: "$sessionId" } } },
      ]),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "section_dwell", sectionId: { $ne: "" }, dwellMs: { $gt: 0 } } },
        { $group: { _id: "$sectionId", avgMs: { $avg: "$dwellMs" }, samples: { $sum: 1 } } },
      ]),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "pageview" } },
        { $group: { _id: "$device.deviceType", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "pageview" } },
        { $group: { _id: "$device.browser", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "pageview" } },
        { $group: { _id: "$device.os", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "pageview" } },
        { $group: { _id: "$location.label", count: { $sum: 1 }, visitors: { $addToSet: "$visitorHash" } } },
        { $project: { _id: 0, label: "$_id", views: "$count", unique: { $size: "$visitors" } } },
        { $sort: { views: -1 } },
        { $limit: 12 },
      ]),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: { $in: ["resume_download", "cv_click"] } } },
        { $group: { _id: "$clickTarget", count: { $sum: 1 } } },
      ]),
      AnalyticsEvent.find({ ...dateFilter, eventType: "lcp_metric", lcpMs: { $gt: 0 } })
        .sort({ createdAt: -1 })
        .limit(500)
        .select("lcpMs")
        .lean(),
    ]);

    const visitCount = visitSessions.length;
    const submittedCount = Math.max(formSubmitSessions.length, contactSubmittedCount);
    const funnel = [
      { step: "Portfolio Visit", count: visitCount },
      { step: "Projects Viewed", count: projectsViewSessions.length },
      { step: "Demo / GitHub Click", count: demoGithubSessions.length },
      { step: "WhatsApp / Form Start", count: waOrFormStartSessions.length },
      { step: "Form Submitted", count: submittedCount },
    ];

    const scrollMap = new Map(scrollAgg.map((r) => [Number(r.milestone), r.count]));
    const scrollDepth = [25, 50, 75, 100].map((pct) => {
      const count = scrollMap.get(pct) || 0;
      const rate = visitCount > 0 ? Math.min(100, Math.round((count / visitCount) * 100)) : 0;
      return { milestone: pct, count, rate };
    });

    const secViewMap = new Map(sectionViewAgg.map((r) => [r._id, { views: r.views, unique: r.sessions.length }]));
    const secDwellMap = new Map(sectionDwellAgg.map((r) => [r._id, Math.round((r.avgMs || 0) / 1000)]));
    const sectionStats = SECTION_ORDER.map((id) => ({
      sectionId: id,
      views: secViewMap.get(id)?.views || 0,
      uniqueSessions: secViewMap.get(id)?.unique || 0,
      avgDwellSec: secDwellMap.get(id) || 0,
    }));

    const resMap = new Map(resumeCounts.map((r) => [r._id || "cv_download", r.count]));
    const resume = {
      downloads: resMap.get("cv_download") || 0,
      views: resMap.get("cv_view") || 0,
      total: (resMap.get("cv_download") || 0) + (resMap.get("cv_view") || 0),
    };

    const sortedLcp = lcpValues.map((x) => x.lcpMs).filter(Number.isFinite).sort((a, b) => a - b);
    let lcp = { sampleCount: 0, avgMs: null, p75Ms: null, rating: "No data" };
    if (sortedLcp.length > 0) {
      const sum = sortedLcp.reduce((a, b) => a + b, 0);
      const avgMs = Math.round(sum / sortedLcp.length);
      const p75Idx = Math.min(sortedLcp.length - 1, Math.floor(sortedLcp.length * 0.75));
      const p75Ms = Math.round(sortedLcp[p75Idx]);
      let rating = "Good";
      if (p75Ms > 4000) rating = "Poor";
      else if (p75Ms > 2500) rating = "Needs Improvement";
      lcp = { sampleCount: sortedLcp.length, avgMs, p75Ms, rating };
    }

    return res.status(200).json({
      ok: true,
      range,
      funnel,
      scrollDepth,
      sectionStats,
      devices: deviceTypeAgg.map((d) => ({ label: d._id || "Desktop", count: d.count })),
      browsers: browserAgg.map((b) => ({ label: b._id || "Other", count: b.count })),
      oses: osAgg.map((o) => ({ label: o._id || "Other", count: o.count })),
      locations: locationAgg,
      resume,
      lcp,
    });
  } catch (err) {
    console.error("[Admin Funnel] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to load funnel & speed metrics." });
  }
});

// GET /api/admin/projects
router.get("/projects", requireAdminAuth, async (req, res) => {
  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  const { range, start, end } = getRangeWindows(req.query.range);
  const dateFilter = start ? { createdAt: { $gte: start, $lte: end } } : {};

  try {
    const [projectAgg, lastClickAgg, totalPageviews, engagementAgg, contactCount] = await Promise.all([
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "project_click" } },
        {
          $group: {
            _id: { projectName: "$projectName", clickTarget: "$clickTarget" },
            count: { $sum: 1 },
          },
        },
      ]),
      AnalyticsEvent.aggregate([
        { $match: { eventType: "project_click" } },
        { $group: { _id: "$projectName", lastClickedAt: { $max: "$createdAt" } } },
      ]),
      AnalyticsEvent.countDocuments({ ...dateFilter, eventType: "pageview" }),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: { $in: ["whatsapp_click", "cv_click", "resume_download"] } } },
        { $group: { _id: "$clickTarget", count: { $sum: 1 } } },
      ]),
      Contact.countDocuments(dateFilter),
    ]);

    const lastClickMap = new Map(lastClickAgg.map((r) => [r._id, r.lastClickedAt]));
    const cachedUptime = getCachedUptimeSummary();
    const uptimeMap = new Map((cachedUptime?.sites || []).map((s) => [s.name, s]));

    const projects = PROJECT_NAMES.map((name) => {
      let liveDemo = 0;
      let github = 0;
      for (const row of projectAgg) {
        if (row._id.projectName === name) {
          if (row._id.clickTarget === "live_demo") liveDemo = row.count;
          if (row._id.clickTarget === "github") github = row.count;
        }
      }
      const total = liveDemo + github;
      const conversionShare =
        totalPageviews > 0 ? Number(((total / totalPageviews) * 100).toFixed(1)) : 0;
      const uptime = uptimeMap.get(name);
      return {
        name,
        liveDemo,
        github,
        total,
        conversionShare,
        lastClickedAt: lastClickMap.get(name) || null,
        liveUrl: PROJECT_META[name]?.liveUrl || "",
        githubUrl: PROJECT_META[name]?.githubUrl || "",
        uptimeStatus: uptime?.status || "unchecked",
        latencyMs: uptime?.latencyMs || null,
      };
    });

    const engMap = new Map(engagementAgg.map((e) => [e._id, e.count]));
    const engagement = {
      whatsappHero: engMap.get("whatsapp_hero") || 0,
      whatsappContact: engMap.get("whatsapp_contact") || 0,
      cvDownload: engMap.get("cv_download") || 0,
      cvView: engMap.get("cv_view") || 0,
      contactForm: contactCount,
    };

    return res.status(200).json({ ok: true, range, projects, engagement });
  } catch (err) {
    console.error("[Admin Projects] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to load project analytics." });
  }
});

// GET /api/admin/projects/uptime
router.get("/projects/uptime", requireAdminAuth, async (req, res) => {
  const force = req.query.force === "1" || req.query.force === "true";
  try {
    const result = await checkAllowlistedUptime({ force });
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    console.error("[Admin Uptime] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to check project uptime." });
  }
});

// GET /api/admin/referrers
router.get("/referrers", requireAdminAuth, async (req, res) => {
  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  const { range, start, end } = getRangeWindows(req.query.range);
  const dateFilter = start ? { createdAt: { $gte: start, $lte: end } } : {};
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
  const extraMatch = q
    ? {
        $or: [
          { referrerSource: new RegExp(escapeRegex(q), "i") },
          { referrerHost: new RegExp(escapeRegex(q), "i") },
          { utmSource: new RegExp(escapeRegex(q), "i") },
          { utmCampaign: new RegExp(escapeRegex(q), "i") },
        ],
      }
    : {};

  try {
    const [rows, sourceAgg, utmAgg] = await Promise.all([
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "pageview", ...extraMatch } },
        {
          $group: {
            _id: {
              source: "$referrerSource",
              host: "$referrerHost",
              utmSource: "$utmSource",
              utmMedium: "$utmMedium",
              utmCampaign: "$utmCampaign",
            },
            views: { $sum: 1 },
            visitorsSet: { $addToSet: "$visitorHash" },
          },
        },
        {
          $project: {
            _id: 0,
            source: "$_id.source",
            host: "$_id.host",
            utmSource: "$_id.utmSource",
            utmMedium: "$_id.utmMedium",
            utmCampaign: "$_id.utmCampaign",
            views: 1,
            uniqueVisitors: { $size: "$visitorsSet" },
          },
        },
        { $sort: { views: -1 } },
        { $limit: 50 },
      ]),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "pageview" } },
        { $group: { _id: "$referrerSource", count: { $sum: 1 } } },
      ]),
      AnalyticsEvent.aggregate([
        {
          $match: {
            ...dateFilter,
            eventType: "pageview",
            $or: [{ utmSource: { $ne: "" } }, { utmCampaign: { $ne: "" } }],
          },
        },
        {
          $group: {
            _id: {
              utmSource: "$utmSource",
              utmMedium: "$utmMedium",
              utmCampaign: "$utmCampaign",
            },
            visits: { $sum: 1 },
            visitors: { $addToSet: "$visitorHash" },
          },
        },
        {
          $project: {
            _id: 0,
            utmSource: "$_id.utmSource",
            utmMedium: "$_id.utmMedium",
            utmCampaign: "$_id.utmCampaign",
            visits: 1,
            uniqueVisitors: { $size: "$visitors" },
          },
        },
        { $sort: { visits: -1 } },
        { $limit: 25 },
      ]),
    ]);

    const srcMap = new Map(sourceAgg.map((r) => [r._id || "Other", r.count]));
    const total = Array.from(srcMap.values()).reduce((a, b) => a + b, 0);
    const topReferrers = REFERRER_ORDER.map((source) => {
      const count = srcMap.get(source) || 0;
      const percentage = total > 0 ? Number(((count / total) * 100).toFixed(1)) : 0;
      return { source, count, percentage };
    }).sort((a, b) => b.count - a.count);

    const directCount = srcMap.get("Direct") || 0;
    const searchCount = srcMap.get("Google Search") || 0;
    const socialCount =
      (srcMap.get("LinkedIn") || 0) +
      (srcMap.get("Instagram") || 0) +
      (srcMap.get("GitHub") || 0);
    const otherCount = srcMap.get("Other") || 0;

    return res.status(200).json({
      ok: true,
      range,
      referrers: rows,
      topReferrers,
      utmCampaigns: utmAgg,
      channelGroups: [
        { label: "Direct", count: directCount },
        { label: "Social & Dev", count: socialCount },
        { label: "Search", count: searchCount },
        { label: "Other", count: otherCount },
      ],
      hasSocialTraffic: socialCount > 0,
    });
  } catch (err) {
    console.error("[Admin Referrers] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to load referrers." });
  }
});

// GET /api/admin/leads
router.get("/leads", requireAdminAuth, async (req, res) => {
  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
  const statusFilter = typeof req.query.status === "string" ? req.query.status.trim() : "";

  const baseFilter = {};
  if (q) {
    const rx = new RegExp(escapeRegex(q), "i");
    baseFilter.$or = [{ name: rx }, { email: rx }, { phone: rx }, { subject: rx }, { message: rx }, { notes: rx }];
  }

  const queryFilter = { ...baseFilter };
  if (ALLOWED_LEAD_STATUSES.has(statusFilter)) {
    if (statusFilter === "new") {
      queryFilter.$and = [
        ...(queryFilter.$and || []),
        { $or: [{ status: "new" }, { status: { $exists: false }, read: false }] },
      ];
    } else if (statusFilter === "replied") {
      queryFilter.$and = [
        ...(queryFilter.$and || []),
        { $or: [{ status: "replied" }, { status: { $exists: false }, read: true }] },
      ];
    } else {
      queryFilter.status = statusFilter;
    }
  }

  try {
    const [leads, allDocs] = await Promise.all([
      Contact.find(queryFilter)
        .sort({ createdAt: -1 })
        .limit(100)
        .select("name email phone subject message read status notes source repliedAt smsNotification createdAt")
        .lean(),
      Contact.find({}).select("status read").lean(),
    ]);

    const counts = { all: allDocs.length, new: 0, replied: 0, in_discussion: 0, closed: 0 };
    for (const d of allDocs) {
      const st = d.status || (d.read ? "replied" : "new");
      if (counts[st] !== undefined) counts[st] += 1;
    }

    return res.status(200).json({
      ok: true,
      emailRepliesEnabled: String(process.env.LEAD_EMAIL_REPLIES_ENABLED || "").trim().toLowerCase() === "true",
      counts,
      leads: leads.map((item) => ({
        id: String(item._id),
        name: item.name,
        email: item.email,
        phone: item.phone || "",
        subject: item.subject,
        message: item.message,
        read: Boolean(item.read),
        status: item.status || (item.read ? "replied" : "new"),
        notes: item.notes || "",
        source: item.source || "",
        repliedAt: item.repliedAt || null,
        notificationStatus: item.smsNotification?.status || "pending",
        createdAt: item.createdAt,
      })),
    });
  } catch (err) {
    console.error("[Admin Leads] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to load leads." });
  }
});

// PATCH /api/admin/leads/:id (update status, notes, read)
router.patch("/leads/:id", requireAdminAuth, requireSameOriginCsrf, async (req, res) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ ok: false, error: "Invalid lead ID." });
  }

  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  const updateFields = {};
  if (typeof req.body?.read === "boolean") {
    updateFields.read = req.body.read;
    if (!req.body?.status) {
      updateFields.status = req.body.read ? "replied" : "new";
    }
  }
  if (typeof req.body?.status === "string" && ALLOWED_LEAD_STATUSES.has(req.body.status)) {
    updateFields.status = req.body.status;
    updateFields.read = req.body.status !== "new";
    if (req.body.status === "replied") {
      updateFields.repliedAt = new Date();
    }
  }
  if (typeof req.body?.notes === "string") {
    updateFields.notes = req.body.notes.trim().slice(0, 2000);
  }
  if (typeof req.body?.phone === "string") {
    const phoneCheck = normalizeLeadPhone(req.body.phone);
    if (!phoneCheck.valid) {
      return res.status(400).json({ ok: false, error: phoneCheck.error });
    }
    updateFields.phone = phoneCheck.normalized;
  }

  if (Object.keys(updateFields).length === 0) {
    return res.status(400).json({ ok: false, error: "Nothing to update." });
  }

  try {
    const updated = await Contact.findByIdAndUpdate(id, { $set: updateFields }, { new: true })
      .select("_id read status notes phone repliedAt")
      .lean();
    if (!updated) {
      return res.status(404).json({ ok: false, error: "Lead not found." });
    }
    return res.status(200).json({
      ok: true,
      id: String(updated._id),
      read: updated.read,
      status: updated.status || (updated.read ? "replied" : "new"),
      notes: updated.notes || "",
      phone: updated.phone || "",
      repliedAt: updated.repliedAt || null,
    });
  } catch (err) {
    console.error("[Admin Lead Patch] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to update lead." });
  }
});

// POST /api/admin/leads/:id/reply (Resend email reply, gated by LEAD_EMAIL_REPLIES_ENABLED === 'true')
router.post("/leads/:id/reply", requireAdminAuth, requireSameOriginCsrf, replyLimiter, async (req, res) => {
  const repliesEnabled = String(process.env.LEAD_EMAIL_REPLIES_ENABLED || "").trim().toLowerCase() === "true";
  if (!repliesEnabled) {
    return res.status(400).json({
      ok: false,
      error: "Email replies are currently disabled. Verify a custom sender domain in Resend and set LEAD_EMAIL_REPLIES_ENABLED=true in environment variables to enable.",
    });
  }

  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ ok: false, error: "Invalid lead ID." });
  }

  const subject = typeof req.body?.subject === "string" ? req.body.subject.trim().slice(0, 160) : "";
  const messageBody = typeof req.body?.message === "string" ? req.body.message.trim().slice(0, 4000) : "";
  if (subject.length < 2 || messageBody.length < 5) {
    return res.status(400).json({ ok: false, error: "Please provide both a subject and a message." });
  }

  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  try {
    const lead = await Contact.findById(id).lean();
    if (!lead) {
      return res.status(404).json({ ok: false, error: "Lead not found." });
    }

    const sendResult = await sendLeadReplyEmail({
      toEmail: lead.email,
      toName: lead.name,
      subject,
      messageBody,
    });

    if (!sendResult.ok) {
      return res.status(sendResult.notConfigured ? 500 : 502).json({
        ok: false,
        error: sendResult.error || "Unable to send email reply.",
      });
    }

    await Contact.updateOne(
      { _id: id },
      { $set: { status: "replied", read: true, repliedAt: new Date() } }
    );
    await recordAuditLog({ action: "lead_reply", req, detail: `Replied to lead ${id}` });

    return res.status(200).json({ ok: true, status: "replied" });
  } catch (err) {
    console.error("[Admin Lead Reply] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to send reply." });
  }
});

// DELETE /api/admin/leads/:id
router.delete("/leads/:id", requireAdminAuth, requireSameOriginCsrf, async (req, res) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ ok: false, error: "Invalid lead ID." });
  }

  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  try {
    const deleted = await Contact.findByIdAndDelete(id).lean();
    if (!deleted) {
      return res.status(404).json({ ok: false, error: "Lead not found." });
    }
    return res.status(200).json({ ok: true, id });
  } catch (err) {
    console.error("[Admin Lead Delete] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to delete lead." });
  }
});

// GET /api/admin/security
router.get("/security", requireAdminAuth, async (req, res) => {
  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  const actionFilter = typeof req.query.action === "string" ? req.query.action.trim() : "";
  const logQuery = actionFilter ? { action: actionFilter } : {};

  try {
    const [secState, sessions, auditLogs] = await Promise.all([
      AdminSecurityState.findOne({ key: "singleton" }).lean(),
      AdminSession.find({ expiresAt: { $gt: new Date() } })
        .sort({ lastSeenAt: -1 })
        .limit(20)
        .lean(),
      AdminAuditLog.find(logQuery).sort({ timestamp: -1 }).limit(50).lean(),
    ]);

    return res.status(200).json({
      ok: true,
      otpEnabled: isOtpEnforced(),
      tokenVersion: secState?.tokenVersion || 1,
      activeSessions: sessions.map((s) => ({
        id: String(s._id),
        isCurrent: Boolean(req.admin.jti && s.jti === req.admin.jti),
        device: s.device || "Desktop",
        browser: s.browser || "Unknown",
        ipHashPrefix: s.ipHashPrefix || "",
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
      })),
      auditLogs: auditLogs.map((a) => ({
        timestamp: a.timestamp,
        action: a.action,
        device: a.device,
        ipHashPrefix: a.ipHashPrefix,
        detail: a.detail,
      })),
    });
  } catch (err) {
    console.error("[Admin Security] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to load security data." });
  }
});

// POST /api/admin/security/logout-all
router.post("/security/logout-all", requireAdminAuth, requireSameOriginCsrf, async (req, res) => {
  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  try {
    await Promise.all([
      AdminSecurityState.findOneAndUpdate(
        { key: "singleton" },
        { $inc: { tokenVersion: 1 }, $set: { updatedAt: new Date() } },
        { upsert: true }
      ),
      AdminSession.deleteMany({}),
    ]);

    await recordAuditLog({ action: "logout_all", req, detail: "Invalidated all active admin tokens" });

    res.clearCookie(ADMIN_COOKIE_NAME, {
      httpOnly: true,
      secure: isSecureCookie(req),
      sameSite: "strict",
      path: "/",
    });

    return res.status(200).json({ ok: true, loggedOutAll: true });
  } catch (err) {
    console.error("[Admin Logout All] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to log out all devices." });
  }
});

// GET /api/admin/settings
router.get("/settings", requireAdminAuth, async (_req, res) => {
  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  try {
    const doc = await StudioSettings.findOne({ key: "singleton" }).lean();
    return res.status(200).json({
      ok: true,
      telegramLeadAlertsEnabled: doc ? doc.telegramLeadAlertsEnabled !== false : true,
      autoThankYouEmailEnabled: Boolean(doc?.autoThankYouEmailEnabled),
      emailRepliesEnvEnabled:
        String(process.env.LEAD_EMAIL_REPLIES_ENABLED || "").trim().toLowerCase() === "true",
      resendConfigured: getResendConfig().configured,
    });
  } catch (err) {
    console.error("[Admin Settings Get] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to load settings." });
  }
});

// PATCH /api/admin/settings
router.patch("/settings", requireAdminAuth, requireSameOriginCsrf, async (req, res) => {
  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  const updateSet = { updatedAt: new Date() };
  if (typeof req.body?.telegramLeadAlertsEnabled === "boolean") {
    updateSet.telegramLeadAlertsEnabled = req.body.telegramLeadAlertsEnabled;
  }
  if (typeof req.body?.autoThankYouEmailEnabled === "boolean") {
    updateSet.autoThankYouEmailEnabled = req.body.autoThankYouEmailEnabled;
  }

  try {
    const doc = await StudioSettings.findOneAndUpdate(
      { key: "singleton" },
      { $set: updateSet },
      { upsert: true, new: true }
    ).lean();

    await recordAuditLog({ action: "settings_updated", req, detail: "Updated Studio alerts configuration" });

    return res.status(200).json({
      ok: true,
      telegramLeadAlertsEnabled: doc.telegramLeadAlertsEnabled !== false,
      autoThankYouEmailEnabled: Boolean(doc.autoThankYouEmailEnabled),
    });
  } catch (err) {
    console.error("[Admin Settings Patch] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to update settings." });
  }
});

// POST /api/admin/maintenance/clear-analytics
router.post("/maintenance/clear-analytics", requireAdminAuth, requireSameOriginCsrf, async (req, res) => {
  if (req.body?.confirm !== "CLEAR") {
    return res.status(400).json({ ok: false, error: 'Type "CLEAR" to confirm clearing analytics data.' });
  }

  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  try {
    const [eventsRes, sessionsRes] = await Promise.all([
      AnalyticsEvent.deleteMany({}),
      AnalyticsSession.deleteMany({}),
    ]);

    await recordAuditLog({
      action: "clear_test_data",
      req,
      detail: `Cleared ${eventsRes.deletedCount || 0} events and ${sessionsRes.deletedCount || 0} sessions`,
    });

    return res.status(200).json({
      ok: true,
      deletedEvents: eventsRes.deletedCount || 0,
      deletedSessions: sessionsRes.deletedCount || 0,
    });
  } catch (err) {
    console.error("[Admin Clear Analytics] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to clear analytics data." });
  }
});

// POST /api/admin/digest/send-test
router.post("/digest/send-test", requireAdminAuth, requireSameOriginCsrf, async (_req, res) => {
  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  try {
    const result = await buildAndSendWeeklyDigest();
    if (!result.ok) {
      return res.status(result.notConfigured ? 500 : 502).json({
        ok: false,
        error: result.error || "Unable to send test digest.",
      });
    }
    return res.status(200).json({ ok: true, stats: result.stats });
  } catch (err) {
    console.error("[Admin Test Digest] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to send test digest." });
  }
});

module.exports = router;

