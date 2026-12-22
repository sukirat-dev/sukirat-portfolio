const AdminAuditLog = require("../models/AdminAuditLog");
const { getClientIp, hashDailyIp } = require("../utils/ipHash");
const { parseUserAgent } = require("../utils/userAgent");

async function recordAuditLog({ action, req, detail = "" }) {
  try {
    const uaInfo = parseUserAgent(req?.headers?.["user-agent"] || "");
    const ipHash = req ? hashDailyIp(getClientIp(req)) : "";
    await AdminAuditLog.create({
      timestamp: new Date(),
      action,
      device: `${uaInfo.label} (${uaInfo.deviceType})`.slice(0, 80),
      ipHashPrefix: ipHash ? ipHash.slice(0, 12) : "",
      detail: String(detail || "").slice(0, 160),
    });
  } catch (err) {
    console.warn(`[AuditLog] Failed to record ${action}:`, err?.message || "error");
  }
}

module.exports = { recordAuditLog };

