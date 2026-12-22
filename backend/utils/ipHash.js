const crypto = require("crypto");

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || "0.0.0.0";
}

function hashDailyIp(ip) {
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

function createDailyVisitorHash(req) {
  return hashDailyIp(getClientIp(req));
}

module.exports = {
  getClientIp,
  hashDailyIp,
  createDailyVisitorHash,
};

