const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const AdminSecurityState = require("../models/AdminSecurityState");
const AdminSession = require("../models/AdminSession");
const { ensureDatabaseConnected } = require("../utils/db");

const ADMIN_COOKIE_NAME = "ss_admin_token";

function getAdminConfig() {
  const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const passwordHash = (process.env.ADMIN_PASSWORD_HASH || "").trim();
  const jwtSecret = (process.env.ANALYTICS_JWT_SECRET || "").trim();

  return {
    email,
    passwordHash,
    jwtSecret,
    configured: Boolean(email && passwordHash && jwtSecret.length >= 32),
  };
}

function isOtpEnforced() {
  const flag = String(process.env.ADMIN_OTP_ENABLED || "true").trim().toLowerCase();
  if (flag === "false" && process.env.NODE_ENV !== "production") {
    return false;
  }
  return true;
}

function getAllowedHosts(req) {
  const hosts = new Set(["localhost", "127.0.0.1", "sukirat-portfolio.vercel.app"]);
  const reqHost = String(req.headers["x-forwarded-host"] || req.headers.host || "")
    .split(",")[0]
    .trim()
    .split(":")[0]
    .toLowerCase();
  if (reqHost) hosts.add(reqHost);

  const extra = (process.env.ALLOWED_ORIGINS || "").split(",");
  for (const item of extra) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    try {
      hosts.add(new URL(trimmed).hostname.toLowerCase());
    } catch (_) {
      hosts.add(trimmed.split(":")[0].toLowerCase());
    }
  }
  return hosts;
}

function extractUrlHost(raw) {
  if (!raw || typeof raw !== "string") return "";
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch (_) {
    return "";
  }
}

function isSameOriginRequest(req) {
  const secFetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "same-site" && secFetchSite !== "none") {
    return false;
  }

  const allowed = getAllowedHosts(req);
  const originHost = extractUrlHost(req.headers.origin);
  if (originHost) {
    return allowed.has(originHost);
  }

  const refererHost = extractUrlHost(req.headers.referer);
  if (refererHost) {
    return allowed.has(refererHost);
  }

  // Allow non-browser direct API calls only when Sec-Fetch-Site is absent
  return !secFetchSite;
}

function applyAdminSecurityHeaders(res) {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
}

function requireAdminSecurityHeaders(_req, res, next) {
  applyAdminSecurityHeaders(res);
  next();
}

function requireSameOriginCsrf(req, res, next) {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({
      ok: false,
      error: "Cross-origin request blocked.",
    });
  }
  return next();
}

async function requireAdminAuth(req, res, next) {
  applyAdminSecurityHeaders(res);

  const cfg = getAdminConfig();
  if (!cfg.configured) {
    return res.status(401).json({
      ok: false,
      error: "Unauthorized.",
    });
  }

  const token = req.cookies?.[ADMIN_COOKIE_NAME];
  if (!token || typeof token !== "string") {
    return res.status(401).json({
      ok: false,
      error: "Unauthorized.",
    });
  }

  try {
    const payload = jwt.verify(token, cfg.jwtSecret, {
      algorithms: ["HS256"],
    });
    if (!payload || payload.role !== "admin" || !payload.email) {
      return res.status(401).json({
        ok: false,
        error: "Unauthorized.",
      });
    }

    const dbReady = mongoose.connection.readyState === 1 || (await ensureDatabaseConnected());
    if (dbReady) {
      const secState = await AdminSecurityState.findOne({ key: "singleton" }).lean();
      const currentTv = secState?.tokenVersion || 1;
      const tokenTv = Number.isFinite(Number(payload.tv)) ? Number(payload.tv) : 1;
      if (tokenTv < currentTv) {
        return res.status(401).json({ ok: false, error: "Unauthorized." });
      }

      if (payload.jti) {
        const activeSession = await AdminSession.findOne({ jti: payload.jti }).lean();
        if (!activeSession) {
          return res.status(401).json({ ok: false, error: "Unauthorized." });
        }
        if (Date.now() - new Date(activeSession.lastSeenAt).getTime() > 60000) {
          AdminSession.updateOne({ jti: payload.jti }, { $set: { lastSeenAt: new Date() } }).catch(
            () => {}
          );
        }
      }
    }

    req.admin = {
      email: payload.email,
      jti: payload.jti || "",
      tv: Number.isFinite(Number(payload.tv)) ? Number(payload.tv) : 1,
    };
    return next();
  } catch (_) {
    return res.status(401).json({
      ok: false,
      error: "Unauthorized.",
    });
  }
}

module.exports = {
  ADMIN_COOKIE_NAME,
  getAdminConfig,
  isOtpEnforced,
  getAllowedHosts,
  extractUrlHost,
  applyAdminSecurityHeaders,
  requireAdminSecurityHeaders,
  requireSameOriginCsrf,
  requireAdminAuth,
};

