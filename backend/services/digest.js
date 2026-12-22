const AnalyticsEvent = require("../models/AnalyticsEvent");
const Contact = require("../models/Contact");
const { getAdminConfig } = require("../middleware/adminAuth");
const { getResendConfig, sendWeeklyDigestEmail } = require("./resendOtp");

async function buildAndSendWeeklyDigest() {
  const adminCfg = getAdminConfig();
  if (!adminCfg.email) {
    return { ok: false, notConfigured: true, error: "ADMIN_EMAIL is not configured." };
  }
  if (!getResendConfig().configured) {
    return { ok: false, notConfigured: true, error: "Email service is not configured." };
  }

  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const dateFilter = { createdAt: { $gte: since } };

  const [pageviews, uniqueHashes, projectClicks, whatsappClicks, newLeads, topRefAgg, topProjAgg] =
    await Promise.all([
      AnalyticsEvent.countDocuments({ ...dateFilter, eventType: "pageview" }),
      AnalyticsEvent.distinct("visitorHash", { ...dateFilter, eventType: "pageview" }),
      AnalyticsEvent.countDocuments({ ...dateFilter, eventType: "project_click" }),
      AnalyticsEvent.countDocuments({ ...dateFilter, eventType: "whatsapp_click" }),
      Contact.countDocuments(dateFilter),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "pageview" } },
        { $group: { _id: "$referrerSource", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 1 },
      ]),
      AnalyticsEvent.aggregate([
        { $match: { ...dateFilter, eventType: "project_click" } },
        { $group: { _id: "$projectName", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 1 },
      ]),
    ]);

  const stats = {
    pageviews,
    uniqueVisitors: uniqueHashes.length,
    projectClicks,
    whatsappClicks,
    newLeads,
    topSource: topRefAgg[0]?._id || "Direct",
    topProject: topProjAgg[0]?._id || "None yet",
  };

  const sent = await sendWeeklyDigestEmail({ toEmail: adminCfg.email, stats });
  return { ...sent, stats };
}

module.exports = { buildAndSendWeeklyDigest };

