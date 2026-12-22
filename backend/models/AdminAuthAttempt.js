const mongoose = require("mongoose");

const adminAuthAttemptSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      maxlength: 64,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    firstAttemptAt: {
      type: Date,
      default: Date.now,
    },
    lockedUntil: {
      type: Date,
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    collection: "admin_auth_attempts",
    versionKey: false,
  }
);

adminAuthAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("AdminAuthAttempt", adminAuthAttemptSchema);

