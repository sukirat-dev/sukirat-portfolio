const mongoose = require("mongoose");

const analyticsSessionSchema = new mongoose.Schema(
  {
    sessionId: {
      type: String,
      required: true,
      unique: true,
      maxlength: 64,
    },
    visitorHash: {
      type: String,
      required: true,
      maxlength: 64,
      index: true,
    },
    referrerSource: {
      type: String,
      default: "Direct",
      enum: ["LinkedIn", "GitHub", "Direct", "Instagram", "Google Search", "Other"],
    },
    utmSource: {
      type: String,
      default: "",
      maxlength: 80,
    },
    location: {
      city: { type: String, default: "Unknown", maxlength: 80 },
      region: { type: String, default: "", maxlength: 80 },
      country: { type: String, default: "", maxlength: 16 },
      label: { type: String, default: "Unknown", maxlength: 120 },
    },
    device: {
      browser: { type: String, default: "Other", maxlength: 40 },
      os: { type: String, default: "Other", maxlength: 40 },
      deviceType: { type: String, default: "Desktop", maxlength: 20 },
      label: { type: String, default: "Other", maxlength: 80 },
    },
    currentPath: {
      type: String,
      default: "/",
      maxlength: 120,
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    lastSeenAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    collection: "analytics_sessions",
    versionKey: false,
  }
);

// Automatically expire inactive session documents after 24 hours; historical data stays in analytics_events
analyticsSessionSchema.index({ lastSeenAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 });

module.exports = mongoose.model("AnalyticsSession", analyticsSessionSchema);

