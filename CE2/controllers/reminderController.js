/**
 * Smart Reminders Controller — CampusFlow AI
 *
 * Exposes manual sweep execution and reminder log inspection
 * for the authenticated student.
 */

'use strict';

const ReminderLog = require('../models/ReminderLog');
const reminderService = require('../services/reminderService');

/**
 * @desc    Run smart reminder sweep immediately for the logged-in user
 * @route   POST /api/reminders/run-now
 * @access  Private
 */
const runRemindersNow = async (req, res, next) => {
  try {
    const result = await reminderService.runReminderSweep({ userId: req.user._id });
    const userSummary = result.details?.[0] || {
      userId: String(req.user._id),
      email: req.user.email,
      evaluated: { deadlines24h: 0, attendanceAlerts: 0, conflicts: 0 },
      sent: [],
      skipped: [],
      errors: [],
    };

    return res.status(200).json({
      success: true,
      message: result.alertsSent > 0
        ? `Dispatched ${result.alertsSent} smart reminder alert(s) to ${req.user.email}.`
        : 'Reminder evaluation completed. No new un-notified alerts needed sending.',
      data: {
        smtpConfigured: result.smtpConfigured,
        alertsSent: result.alertsSent,
        alertsSkipped: result.alertsSkipped,
        evaluated: userSummary.evaluated,
        sent: userSummary.sent,
        skipped: userSummary.skipped,
        errors: userSummary.errors,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @desc    Retrieve recent smart reminder delivery logs for the logged-in user
 * @route   GET /api/reminders/logs
 * @access  Private
 */
const getReminderLogs = async (req, res, next) => {
  try {
    const logs = await ReminderLog.find({ userId: req.user._id })
      .sort({ sentAt: -1 })
      .limit(20)
      .lean();

    return res.status(200).json({
      success: true,
      count: logs.length,
      data: logs,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { runRemindersNow, getReminderLogs };
