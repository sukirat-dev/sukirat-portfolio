const crypto = require("crypto");
const express = require("express");
const rateLimit = require("express-rate-limit");

const AnalyticsEvent = require("../models/AnalyticsEvent");
const AnalyticsSession = require("../models/AnalyticsSession");
const { ensureDatabaseConnected } = require("../utils/db");
const { getAllowedHosts, extractUrlHost } = require("../middleware/adminAuth");

const router = express.Router();

const ALLOWED_EVENTS = new Set([
  "pageview",
  "heartbeat",
  "project_click",
  "whatsapp_click",
  "contact_submit",
  "cv_click",
]);

const ALLOWED_PROJECTS = new Set(["", "LifeDrop", "Rudra Dance School", "Sodhi Growth Hub"]);

const ALLOWED_CLICK_TARGETS = new Set([
  "",
  "live_demo",
  "github",
  "whatsapp_hero",
  "whatsapp_contact",
  "contact_form",
  "cv_download",
  "cv_view",
]);

const BOT_UA_PATTERN =
  /bot|crawler|spider|slurp|bingpreview|facebookexternalhit|whatsapp|telegrambot|discordbot|linkedinbot|twitterbot|headlesschrome|puppeteer|playwright|lighthouse|pagespeed|pingdom|uptime/i;

const trackLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({ ok: false, error: "Rate limit exceeded." });
  },
});

function sanitizeText(val, maxLen) {
  if (typeof val !== "string") return "";
  return val
    .replace(/[\u0000-\u001F\u007F<>]/g, "")
    .trim()
    .slice(0, maxLen);
}

function safeDecodeHeader(val, maxLen) {
  if (typeof val !== "string" || !val.trim()) return "";
  try {
    return sanitizeText(decodeURIComponent(val), maxLen);
  } catch (_) {
    return sanitizeText(val, maxLen);
  }
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || "0.0.0.0";
}

function createDailyVisitorHash(req) {
  const ip = getClientIp(req);
  const utcDay = new Date().toISOString().slice(0, 10);
  const salt = (
    process.env.ANALYTICS_IP_SALT ||
    process.env.ANALYTICS_JWT_SECRET ||
    "fallback-dev-salt"
  ).trim();
  return crypto
    .createHash("sha256")
    .update(`${ip}:${utcDay}:${salt}`)
    .digest("hex");
}

function extractLocation(req) {
  const city = safeDecodeHeader(req.headers["x-vercel-ip-city"], 80);
  const region = safeDecodeHeader(req.headers["x-vercel-ip-country-region"], 80);
  const country = safeDecodeHeader(req.headers["x-vercel-ip-country"], 16).toUpperCase();

  let label = "Unknown";
  if (city && country) {
    label = `${city}, ${country}`;
  } else if (city) {
    label = city;
  } else if (country) {
    label = country;
  }

  return {
    city: city || "Unknown",
    region,
    country,
    label,
  };
}

function parseUserAgent(uaRaw) {
  const ua = typeof uaRaw === "string" ? uaRaw : "";

  let browser = "Other";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
  else if (/Chrome\/|CriOS\//i.test(ua) && !/Edg\//i.test(ua)) browser = "Chrome";
  else if (/Firefox\/|FxiOS\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua) && !/Chrome\/|CriOS\//i.test(ua)) browser = "Safari";

  let os = "Other";
  if (/Windows NT/i.test(ua)) os = "Windows";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  let deviceType = "Desktop";
  if (/iPad|Tablet/i.test(ua)) deviceType = "Tablet";
  else if (/Mobi|Android|iPhone|iPod/i.test(ua)) deviceType = "Mobile";

  return {
    browser,
    os,
    deviceType,
    label: `${browser} · ${os}`,
  };
}

function classifyReferrer(referrerRaw, utmSource) {
  const utm = sanitizeText(utmSource, 80).toLowerCase();
  const host = extractUrlHost(referrerRaw);
  const candidate = utm || host;

  if (!candidate) {
    return { source: "Direct", host: "" };
  }
  if (/linkedin|lnkd\.in/i.test(candidate)) {
    return { source: "LinkedIn", host };
  }
  if (/github/i.test(candidate)) {
    return { source: "GitHub", host };
  }
  if (/instagram|l\.instagram/i.test(candidate)) {
    return { source: "Instagram", host };
  }
  if (/google\./i.test(candidate) || candidate === "google") {
    return { source: "Google Search", host };
  }

  return { source: "Other", host };
}

router.post("/track", trackLimiter, async (req, res) => {
  // Validate Origin / Referer against allowed portfolio domains
  const allowedHosts = getAllowedHosts(req);
  const originHost = extractUrlHost(req.headers.origin);
  const refererHost = extractUrlHost(req.headers.referer);
  const callerHost = originHost || refererHost;

  if (!callerHost || !allowedHosts.has(callerHost)) {
    return res.status(403).json({ ok: false, error: "Forbidden origin." });
  }

  const ua = String(req.headers["user-agent"] || "");
  if (!ua || BOT_UA_PATTERN.test(ua)) {
    return res.status(200).json({ ok: true, ignored: true });
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const eventType = sanitizeText(body.eventType, 30);
  if (!ALLOWED_EVENTS.has(eventType)) {
    return res.status(400).json({ ok: false, error: "Invalid eventType." });
  }

  const rawPath = sanitizeText(body.path, 120) || "/";
  if (rawPath.startsWith("/studio-analytics") || rawPath.startsWith("/api/admin")) {
    return res.status(200).json({ ok: true, ignored: true });
  }

  const sessionId = sanitizeText(body.sessionId, 64);
  if (!sessionId || !/^[A-Za-z0-9_-]{8,64}$/.test(sessionId)) {
    return res.status(400).json({ ok: false, error: "Invalid sessionId." });
  }

  const projectName = sanitizeText(body.projectName, 60);
  if (!ALLOWED_PROJECTS.has(projectName)) {
    return res.status(400).json({ ok: false, error: "Invalid projectName." });
  }

  const clickTarget = sanitizeText(body.clickTarget, 40);
  if (!ALLOWED_CLICK_TARGETS.has(clickTarget)) {
    return res.status(400).json({ ok: false, error: "Invalid clickTarget." });
  }

  const utmSource = sanitizeText(body.utmSource, 80);
  const utmMedium = sanitizeText(body.utmMedium, 80);
  const utmCampaign = sanitizeText(body.utmCampaign, 80);
  const referrerUrl = sanitizeText(body.referrer, 240);
  const referrerInfo = classifyReferrer(referrerUrl, utmSource);

  const isDbConnected = await ensureDatabaseConnected();
  if (!isDbConnected) {
    return res.status(503).json({ ok: false, error: "Database unavailable." });
  }

  const visitorHash = createDailyVisitorHash(req);
  const location = extractLocation(req);
  const device = parseUserAgent(ua);
  const now = new Date();

  try {
    // Upsert active session for live visitors tracking
    await AnalyticsSession.findOneAndUpdate(
      { sessionId },
      {
        $set: {
          visitorHash,
          location,
          device,
          currentPath: rawPath,
          lastSeenAt: now,
        },
        $setOnInsert: {
          sessionId,
          referrerSource: referrerInfo.source,
          utmSource,
          startedAt: now,
        },
      },
      { upsert: true, new: true }
    );

    if (eventType !== "heartbeat") {
      await AnalyticsEvent.create({
        eventType,
        sessionId,
        visitorHash,
        path: rawPath,
        referrerSource: referrerInfo.source,
        referrerHost: referrerInfo.host,
        utmSource,
        utmMedium,
        utmCampaign,
        projectName,
        clickTarget,
        location,
        device,
        createdAt: now,
      });
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("[Analytics Track] Error:", err.message);
    return res.status(500).json({ ok: false, error: "Tracking error." });
  }
});

module.exports = router;

