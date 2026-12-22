const mongoose = require("mongoose");

const contactSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 160,
    },
    phone: {
      type: String,
      default: "",
      trim: true,
      maxlength: 20,
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 160,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      minlength: 10,
      maxlength: 3000,
    },
    submissionHash: {
      type: String,
      required: true,
      index: true,
    },
    read: {
      type: Boolean,
      default: false,
      index: true,
    },
    status: {
      type: String,
      enum: ["new", "replied", "in_discussion", "closed"],
      default: "new",
      index: true,
    },
    notes: {
      type: String,
      default: "",
      trim: true,
      maxlength: 2000,
    },
    source: {
      type: String,
      default: "",
      trim: true,
      maxlength: 160,
    },
    repliedAt: {
      type: Date,
      default: null,
    },
    smsNotification: {
      status: {
        type: String,
        enum: ["pending", "sent", "failed", "skipped"],
        default: "pending",
      },
      provider: {
        type: String,
        default: "telegram",
      },
      requestId: {
        type: String,
        default: null,
      },
      error: {
        type: String,
        default: null,
      },
      attemptedAt: {
        type: Date,
        default: null,
      },
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

module.exports = mongoose.model("Contact", contactSchema);

