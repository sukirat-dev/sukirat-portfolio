const mongoose = require("mongoose");

const adminSessionSchema = new mongoose.Schema(
  {
    jti: {
      type: String,
      required: true,
      unique: true,
      maxlength: 64,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 160,
    },
    device: {
      type: String,
      default: "Desktop",
      maxlength: 30,
    },
    browser: {
      type: String,
      default: "Unknown",
      maxlength: 80,
    },
    ipHashPrefix: {
      type: String,
      default: "",
      maxlength: 16,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
    lastSeenAt: {
      type: Date,
      default: Date.now,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    collection: "admin_sessions",
    versionKey: false,
  }
);

adminSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("AdminSession", adminSessionSchema);

