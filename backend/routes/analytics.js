const express = require("express");
const rateLimit = require("express-rate-limit");

const AnalyticsEvent = require("../models/AnalyticsEvent");
const AnalyticsSession = require("../models/AnalyticsSession");
const { ensureDatabaseConnected } = require("../utils/db");
const { createDailyVisitorHash } = require("../utils/ipHash");
const { parseUserAgent } = require("../utils/userAgent");
const { getAllowedHosts, extractUrlHost } = require("../middleware/adminAuth");

const router = express.Router();

const ALLOWED_EVENTS = new Set([
  "pageview",
  "heartbeat",
  "project_click",
  "whatsapp_click",
  "contact_submit",
  "cv_click",
  "scroll_depth",
  "section_view",
  "section_dwell",
  "form_start",
  "form_submit",
  "resume_download",
  "lcp_metric",
]);

const DEDUPED_EVENTS = new Set([
  "project_click",
  "whatsapp_click",
  "contact_submit",
  "cv_click",
  "scroll_depth",
  "section_view",
  "form_start",
  "form_submit",
  "resume_download",
  "lcp_metric",
]);

const ALLOWED_PROJECTS = new Set(["", "LifeDrop", "Rudra Dance School", "Sodhi Growth Hub"]);
const ALLOWED_SECTIONS = new Set([
  "",
  "home",
  "about",
  "skills",
  "projects",
  "journey",
  "certifications",
  "contact",
]);
const ALLOWED_SCROLL_MILESTONES = new Set([25, 50, 75, 100]);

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
  /bot|crawler|spider|slurp|bingpreview|facebookexternalhit|whatsapp|telegrambot|discordbot|linkedinbot|twitterbot|headlesschrome|puppeteer|playwright|lighthouse|pagespeed|pingdom|uptime|vercel-screenshot|curl\/|wget\/|python-requests/i;

const trackLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 160,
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
  } else if (/localhost|127\.0\.0\.1/.test(String(req.headers.host || ""))) {
    label = "Local";
  }

  return {
    city: city || (label === "Local" ? "Local" : "Unknown"),
    region,
    country,
    label,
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

  const sectionId = sanitizeText(body.sectionId, 40);
  if (!ALLOWED_SECTIONS.has(sectionId)) {
    return res.status(400).json({ ok: false, error: "Invalid sectionId." });
  }

  let scrollMilestone = null;
  if (eventType === "scroll_depth") {
    const parsed = Number(body.scrollMilestone);
    if (!ALLOWED_SCROLL_MILESTONES.has(parsed)) {
      return res.status(400).json({ ok: false, error: "Invalid scrollMilestone." });
    }
    scrollMilestone = parsed;
  }

  let dwellMs = null;
  if (eventType === "section_dwell") {
    const parsed = Math.round(Number(body.dwellMs));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return res.status(200).json({ ok: true, ignored: true });
    }
    dwellMs = Math.min(3600000, parsed);
  }

  let lcpMs = null;
  if (eventType === "lcp_metric") {
    const parsed = Math.round(Number(body.lcpMs));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return res.status(200).json({ ok: true, ignored: true });
    }
    lcpMs = Math.min(120000, parsed);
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
      if (DEDUPED_EVENTS.has(eventType)) {
        const thirtyMinAgo = new Date(now.getTime() - 30 * 60 * 1000);
        const dup = await AnalyticsEvent.findOne({
          sessionId,
          eventType,
          projectName,
          clickTarget,
          sectionId,
          scrollMilestone,
          createdAt: { $gte: thirtyMinAgo },
        })
          .select("_id")
          .lean();

        if (dup) {
          return res.status(200).json({ ok: true, deduplicated: true });
        }
      }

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
        scrollMilestone,
        sectionId,
        dwellMs,
        lcpMs,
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
