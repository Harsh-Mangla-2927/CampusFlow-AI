const mongoose = require('mongoose');

const reminderLogSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ['deadline_24h', 'attendance_dropping', 'conflict_alert'],
      required: true,
    },
    referenceKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 512,
    },
    sentAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
  },
  {
    timestamps: false,
  }
);

// Fast deduplication lookup within 24-hour rolling window
reminderLogSchema.index({ userId: 1, type: 1, referenceKey: 1, sentAt: -1 });

// Automatically expire reminder history entries after 7 days
reminderLogSchema.index({ sentAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

module.exports = mongoose.model('ReminderLog', reminderLogSchema);
