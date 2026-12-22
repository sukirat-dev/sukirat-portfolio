const mongoose = require("mongoose");

const adminSecurityStateSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: "singleton",
    },
    tokenVersion: {
      type: Number,
      default: 1,
      min: 1,
    },
    updatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    collection: "admin_security_state",
    versionKey: false,
  }
);

module.exports = mongoose.model("AdminSecurityState", adminSecurityStateSchema);

