const mongoose = require("mongoose");

const adminOtpChallengeSchema = new mongoose.Schema(
  {
    challengeId: {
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
      index: true,
    },
    otpHash: {
      type: String,
      required: true,
      maxlength: 64,
    },
    otpExpiresAt: {
      type: Date,
      required: true,
    },
    challengeExpiresAt: {
      type: Date,
      required: true,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    resendCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastSentAt: {
      type: Date,
      required: true,
    },
    ipHash: {
      type: String,
      default: "",
      maxlength: 64,
    },
  },
  {
    collection: "admin_otp_challenges",
    versionKey: false,
  }
);

// Automatically remove expired challenges after the 15-minute resend/session window
adminOtpChallengeSchema.index({ challengeExpiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("AdminOtpChallenge", adminOtpChallengeSchema);

