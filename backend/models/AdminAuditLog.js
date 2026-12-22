const mongoose = require("mongoose");

const adminAuditLogSchema = new mongoose.Schema(
  {
    timestamp: {
      type: Date,
      default: Date.now,
    },
    action: {
      type: String,
      required: true,
      enum: [
        "login_success",
        "wrong_password",
        "wrong_otp",
        "otp_resent",
        "logout",
        "logout_all",
        "clear_test_data",
        "lead_reply",
        "settings_updated",
      ],
      index: true,
    },
    device: {
      type: String,
      default: "Unknown",
      maxlength: 80,
    },
    ipHashPrefix: {
      type: String,
      default: "",
      maxlength: 16,
    },
    detail: {
      type: String,
      default: "",
      maxlength: 160,
    },
  },
  {
    collection: "admin_audit_logs",
    versionKey: false,
  }
);

// Auto-expire audit logs after 90 days
adminAuditLogSchema.index({ timestamp: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

module.exports = mongoose.model("AdminAuditLog", adminAuditLogSchema);

