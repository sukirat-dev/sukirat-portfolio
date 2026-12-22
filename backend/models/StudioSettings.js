const mongoose = require("mongoose");

const studioSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: "singleton",
    },
    telegramLeadAlertsEnabled: {
      type: Boolean,
      default: true,
    },
    autoThankYouEmailEnabled: {
      type: Boolean,
      default: false,
    },
    updatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    collection: "studio_settings",
    versionKey: false,
  }
);

module.exports = mongoose.model("StudioSettings", studioSettingsSchema);

