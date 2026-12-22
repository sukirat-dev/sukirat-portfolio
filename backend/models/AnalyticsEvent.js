const mongoose = require("mongoose");

const analyticsEventSchema = new mongoose.Schema(
  {
    eventType: {
      type: String,
      required: true,
      enum: [
        "pageview",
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
      ],
      index: true,
    },
    sessionId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 64,
      index: true,
    },
    visitorHash: {
      type: String,
      required: true,
      maxlength: 64,
      index: true,
    },
    path: {
      type: String,
      default: "/",
      trim: true,
      maxlength: 120,
    },
    referrerSource: {
      type: String,
      default: "Direct",
      enum: ["LinkedIn", "GitHub", "Direct", "Instagram", "Google Search", "Other"],
      index: true,
    },
    referrerHost: {
      type: String,
      default: "",
      trim: true,
      maxlength: 160,
    },
    utmSource: {
      type: String,
      default: "",
      trim: true,
      maxlength: 80,
    },
    utmMedium: {
      type: String,
      default: "",
      trim: true,
      maxlength: 80,
    },
    utmCampaign: {
      type: String,
      default: "",
      trim: true,
      maxlength: 80,
    },
    projectName: {
      type: String,
      default: "",
      enum: ["", "LifeDrop", "Rudra Dance School", "Sodhi Growth Hub"],
      index: true,
    },
    clickTarget: {
      type: String,
      default: "",
      enum: [
        "",
        "live_demo",
        "github",
        "whatsapp_hero",
        "whatsapp_contact",
        "contact_form",
        "cv_download",
        "cv_view",
      ],
    },
    scrollMilestone: {
      type: Number,
      default: null,
    },
    sectionId: {
      type: String,
      default: "",
      maxlength: 40,
    },
    dwellMs: {
      type: Number,
      default: null,
      min: 0,
      max: 3600000,
    },
    lcpMs: {
      type: Number,
      default: null,
      min: 0,
      max: 120000,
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
    createdAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    collection: "analytics_events",
    versionKey: false,
  }
);

analyticsEventSchema.index({ createdAt: -1, eventType: 1 });
analyticsEventSchema.index({ eventType: 1, projectName: 1, createdAt: -1 });

module.exports = mongoose.model("AnalyticsEvent", analyticsEventSchema);

