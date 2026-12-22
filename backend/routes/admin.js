const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

const Contact = require("../models/Contact");
const AnalyticsEvent = require("../models/AnalyticsEvent");
const AnalyticsSession = require("../models/AnalyticsSession");
const AdminAuthAttempt = require("../models/AdminAuthAttempt");
const AdminOtpChallenge = require("../models/AdminOtpChallenge");
const { ensureDatabaseConnected } = require("../utils/db");
const { getClientIp, hashDailyIp } = require("../utils/ipHash");
const { getResendConfig, sendAdminOtpEmail } = require("../services/resendOtp");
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
const PROJECT_NAMES = ["LifeDrop", "Rudra Dance School", "Sodhi Growth Hub"];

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

function issueAdminSessionCookie(req, res, cfg) {
  const token = jwt.sign(
    { role: "admin", email: cfg.email },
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
        return res.status(429).json({
          ok: false,
          error: "Too many failed attempts. Please try again later.",
        });
      }

      return res.status(401).json({
        ok: false,
        error: "Invalid credentials",
      });
    }

    // Password verified — clear failed password attempts
    await AdminAuthAttempt.deleteOne({ key: attemptKey });

    // Allow skipping OTP ONLY when explicitly disabled outside production
    if (!isOtpEnforced()) {
      issueAdminSessionCookie(req, res, cfg);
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
        return res.status(429).json({
          ok: false,
          error: "Too many incorrect codes. Please sign in again.",
          code: "MAX_ATTEMPTS",
        });
      }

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

    issueAdminSessionCookie(req, res, cfg);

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
router.post("/logout", requireSameOriginCsrf, (req, res) => {
  res.clearCookie(ADMIN_COOKIE_NAME, {
    httpOnly: true,
    secure: isSecureCookie(req),
    sameSite: "strict",
    path: "/",
  });
  return res.status(200).json({ ok: true, authenticated: false });
});

// GET /api/admin/me
router.get("/me", requireAdminAuth, (req, res) => {
  return res.status(200).json({
    ok: true,
    authenticated: true,
    email: req.admin.email,
  });
});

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
      prevPageviews,
      prevUniqueHashes,
      prevProjectClicks,
      prevWhatsappClicks,
      prevContactLeads,
      dailyAgg,
      referrerAgg,
      recentEvents,
      projectClickAgg,
      whatsappTotalClicks,
    ] = await Promise.all([
      AnalyticsSession.countDocuments({ lastSeenAt: { $gte: activeCutoff } }),
      AnalyticsEvent.countDocuments({ ...dateFilter, eventType: "pageview" }),
      AnalyticsEvent.distinct("visitorHash", { ...dateFilter, eventType: "pageview" }),
      AnalyticsEvent.countDocuments({ ...dateFilter, eventType: "project_click" }),
      AnalyticsEvent.countDocuments({ ...dateFilter, eventType: "whatsapp_click" }),
      Contact.countDocuments(dateFilter),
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

    // Build continuous daily series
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

    // Referrers breakdown
    const refMap = new Map(referrerAgg.map((r) => [r._id || "Other", r.count]));
    const totalRefCount = Array.from(refMap.values()).reduce((sum, n) => sum + n, 0);
    const topReferrers = REFERRER_ORDER.map((source) => {
      const count = refMap.get(source) || 0;
      const percentage = totalRefCount > 0 ? Number(((count / totalRefCount) * 100).toFixed(1)) : 0;
      return { source, count, percentage };
    }).sort((a, b) => b.count - a.count);

    // Project & link clicks breakdown
    const projMap = new Map(projectClickAgg.map((p) => [p._id, p.count]));
    const clicksBreakdown = [
      { label: "LifeDrop", count: projMap.get("LifeDrop") || 0 },
      { label: "Rudra Dance School", count: projMap.get("Rudra Dance School") || 0 },
      { label: "Sodhi Growth Hub", count: projMap.get("Sodhi Growth Hub") || 0 },
      { label: "WhatsApp Button", count: whatsappTotalClicks },
      { label: "Contact Form", count: contactLeadsCount },
    ];

    return res.status(200).json({
      ok: true,
      range,
      onlineCount,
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
    const sessions = await AnalyticsSession.find(filter)
      .sort({ lastSeenAt: -1 })
      .limit(100)
      .select("location referrerSource device currentPath lastSeenAt startedAt")
      .lean();

    return res.status(200).json({
      ok: true,
      onlineCount: sessions.length,
      sessions: sessions.map((s) => ({
        location: s.location?.label || "Unknown",
        source: s.referrerSource || "Direct",
        device: s.device?.label || "Other",
        path: s.currentPath || "/",
        lastSeenAt: s.lastSeenAt,
        startedAt: s.startedAt,
      })),
    });
  } catch (err) {
    console.error("[Admin Live] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to load live visitors." });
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
    const [projectAgg, engagementAgg, contactCount] = await Promise.all([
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
        { $match: { ...dateFilter, eventType: { $in: ["whatsapp_click", "cv_click"] } } },
        { $group: { _id: "$clickTarget", count: { $sum: 1 } } },
      ]),
      Contact.countDocuments(dateFilter),
    ]);

    const projects = PROJECT_NAMES.map((name) => {
      let liveDemo = 0;
      let github = 0;
      for (const row of projectAgg) {
        if (row._id.projectName === name) {
          if (row._id.clickTarget === "live_demo") liveDemo = row.count;
          if (row._id.clickTarget === "github") github = row.count;
        }
      }
      return {
        name,
        liveDemo,
        github,
        total: liveDemo + github,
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
    const rows = await AnalyticsEvent.aggregate([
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
    ]);

    return res.status(200).json({ ok: true, range, referrers: rows });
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
  const filter = {};
  if (q) {
    const rx = new RegExp(escapeRegex(q), "i");
    filter.$or = [{ name: rx }, { email: rx }, { subject: rx }, { message: rx }];
  }

  try {
    const leads = await Contact.find(filter)
      .sort({ createdAt: -1 })
      .limit(100)
      .select("name email subject message read smsNotification createdAt")
      .lean();

    return res.status(200).json({
      ok: true,
      leads: leads.map((item) => ({
        id: String(item._id),
        name: item.name,
        email: item.email,
        subject: item.subject,
        message: item.message,
        read: Boolean(item.read),
        notificationStatus: item.smsNotification?.status || "pending",
        createdAt: item.createdAt,
      })),
    });
  } catch (err) {
    console.error("[Admin Leads] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to load leads." });
  }
});

// PATCH /api/admin/leads/:id (mark read/unread)
router.patch("/leads/:id", requireAdminAuth, requireSameOriginCsrf, async (req, res) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ ok: false, error: "Invalid lead ID." });
  }

  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  const read = typeof req.body?.read === "boolean" ? req.body.read : true;
  try {
    const updated = await Contact.findByIdAndUpdate(id, { $set: { read } }, { new: true })
      .select("_id read")
      .lean();
    if (!updated) {
      return res.status(404).json({ ok: false, error: "Lead not found." });
    }
    return res.status(200).json({ ok: true, id: String(updated._id), read: updated.read });
  } catch (err) {
    console.error("[Admin Lead Patch] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Failed to update lead." });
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

module.exports = router;

