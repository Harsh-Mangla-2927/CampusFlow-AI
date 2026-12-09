/**
 * Smart Reminders Service — CampusFlow AI
 *
 * Evaluates each active student for:
 *  1. Deadlines within the next 24 hours (incomplete tasks & upcoming exams)
 *  2. Dropping attendance (< 75% cutoff or 75%–77% danger zone)
 *  3. 48-hour Collision Defense Radar conflicts (via conflictEngine)
 *
 * Deduplicates notifications using ReminderLog so the same alert reference
 * is never emailed more than once per 24 hours, and schedules hourly sweeps
 * via node-cron.
 */

'use strict';

const cron = require('node-cron');
const mongoose = require('mongoose');
const User = require('../models/User');
const Subject = require('../models/Subject');
const Task = require('../models/Task');
const Exam = require('../models/Exam');
const ReminderLog = require('../models/ReminderLog');
const emailService = require('./emailService');
const { calculatePriorities } = require('./priorityEngine');
const { detectConflicts } = require('./conflictEngine');
const {
  calculatePercentage,
  calculateClassesToAttend,
  calculateClassesCanMiss,
} = require('../utils/attendanceCalculations');

const DEDUP_WINDOW_MS = 24 * 60 * 60 * 1000;
const DEADLINE_WINDOW_MS = 24 * 60 * 60 * 1000;
const DEADLINE_EXTENDED_HOURS_MS = 36 * 60 * 60 * 1000;
const DEFAULT_CRON_SCHEDULE = '0 * * * *';
const ATTENDANCE_DANGER_CEILING = 77;

const getTaskDueDate = (task) => task?.deadline || task?.dueDate || null;
const getExamDate = (exam) => exam?.date || exam?.examDate || null;

const formatLocalYmd = (date) => (
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
);

let scheduledTask = null;
let sweepInProgress = false;
const userSweepQueue = new Map();

/**
 * Returns normalized reminder preferences with safe true defaults.
 */
function getEffectivePreferences(user) {
  const prefs = user?.reminderPreferences || {};
  return {
    enabled: prefs.enabled !== undefined ? Boolean(prefs.enabled) : true,
    deadline24h: prefs.deadline24h !== undefined ? Boolean(prefs.deadline24h) : true,
    attendanceDropping: prefs.attendanceDropping !== undefined ? Boolean(prefs.attendanceDropping) : true,
    conflictAlerts: prefs.conflictAlerts !== undefined ? Boolean(prefs.conflictAlerts) : true,
  };
}

/**
 * Checks whether an alert with (userId, type, referenceKey) was already sent in the last 24h.
 */
async function wasRecentlySent(userId, type, referenceKey, now = new Date()) {
  const cutoff = new Date(now.getTime() - DEDUP_WINDOW_MS);
  const existing = await ReminderLog.findOne({
    userId,
    type,
    referenceKey,
    sentAt: { $gte: cutoff },
  }).lean();
  return Boolean(existing);
}

/**
 * Persists sent ReminderLog entries after successful delivery.
 */
async function recordSentAlerts(userId, type, referenceKeys, sentAt = new Date()) {
  if (!Array.isArray(referenceKeys) || referenceKeys.length === 0) return;
  await ReminderLog.insertMany(
    referenceKeys.map((referenceKey) => ({
      userId,
      type,
      referenceKey,
      sentAt,
    }))
  );
}

/**
 * Checks whether a task deadline or exam date falls within the active 24-hour alert window:
 * includes any date from startOfToday (00:00:00 local) through endOfTomorrow (23:59:59 of the
 * next calendar day, or now + 36 hours), plus UTC-midnight (00:00:00.000Z) date-only records
 * matching today's or tomorrow's local calendar date.
 */
function isDueWithinReminderWindow(rawDate, now = new Date()) {
  if (!rawDate) return false;
  const d = new Date(rawDate);
  if (Number.isNaN(d.getTime())) return false;

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const endOfTomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 23, 59, 59, 999);
  const plus36h = new Date(now.getTime() + DEADLINE_EXTENDED_HOURS_MS);
  const windowEnd = new Date(Math.max(endOfTomorrow.getTime(), plus36h.getTime()));

  if (d >= startOfToday && d <= windowEnd) {
    return true;
  }

  const isUtcMidnight =
    d.getUTCHours() === 0 &&
    d.getUTCMinutes() === 0 &&
    d.getUTCSeconds() === 0 &&
    d.getUTCMilliseconds() === 0;

  if (isUtcMidnight) {
    const localTodayYmd = formatLocalYmd(now);
    const localTomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
    const localTomorrowYmd = formatLocalYmd(localTomorrow);
    const dateYmd = d.toISOString().slice(0, 10);
    if (dateYmd === localTodayYmd || dateYmd === localTomorrowYmd) {
      return true;
    }
  }

  return false;
}

/**
 * Evaluates all three smart reminder checks for a single student.
 */
async function evaluateUserReminders(user, { now = new Date(), emailSender = emailService } = {}) {
  const prefs = getEffectivePreferences(user);
  const summary = {
    userId: String(user._id),
    email: user.email,
    evaluated: { deadlines24h: 0, attendanceAlerts: 0, conflicts: 0 },
    sent: [],
    skipped: [],
    errors: [],
  };

  if (!user.email || user.isActive === false || !prefs.enabled) {
    summary.skipped.push({ type: 'all', reason: 'disabled_or_inactive' });
    return summary;
  }

  const [subjects, tasks, exams] = await Promise.all([
    Subject.find({ user: user._id, isActive: true }).lean(),
    Task.find({ user: user._id, status: { $ne: 'Completed' } }).populate('subject', 'name code').lean(),
    Exam.find({ user: user._id, status: { $nin: ['Completed', 'Cancelled'] } }).populate('subject', 'name code').lean(),
  ]);

  // ── 1. Deadlines due today or tomorrow (including date-only values) ────────
  if (prefs.deadline24h) {
    const normalizedTasks = tasks.map((t) => ({
      ...t,
      deadline: getTaskDueDate(t),
    }));
    const prioritizedTasks = calculatePriorities(normalizedTasks);

    const dueTasks = prioritizedTasks
      .filter((t) => isDueWithinReminderWindow(getTaskDueDate(t), now))
      .map((t) => ({
        referenceKey: `task_${t._id}`,
        kind: t.type || 'Task',
        title: t.title,
        subjectLabel: t.subject ? `${t.subject.name}${t.subject.code ? ` (${t.subject.code})` : ''}` : 'General',
        dueAt: getTaskDueDate(t),
        priorityLevel: t.priorityLevel || 'MEDIUM',
        priorityScore: t.priorityScore || 0,
      }));

    const dueExams = exams
      .filter((e) => isDueWithinReminderWindow(getExamDate(e), now))
      .map((e) => ({
        referenceKey: `exam_${e._id}`,
        kind: 'Exam',
        title: e.name,
        subjectLabel: e.subject ? `${e.subject.name}${e.subject.code ? ` (${e.subject.code})` : ''}` : 'General',
        dueAt: getExamDate(e),
        priorityLevel: e.difficulty === 'Hard' ? 'HIGH' : 'MEDIUM',
        priorityScore: null,
      }));

    const allDue = [...dueTasks, ...dueExams].sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
    summary.evaluated.deadlines24h = allDue.length;

    const unsentDeadlines = [];
    for (const item of allDue) {
      const dup = await wasRecentlySent(user._id, 'deadline_24h', item.referenceKey, now);
      if (dup) {
        summary.skipped.push({ type: 'deadline_24h', referenceKey: item.referenceKey, reason: 'dedup_24h' });
      } else {
        unsentDeadlines.push(item);
      }
    }

    if (unsentDeadlines.length > 0) {
      try {
        const delivery = await emailSender.sendDeadlineReminderEmail({
          toEmail: user.email,
          userName: user.name,
          items: unsentDeadlines,
        });
        if (delivery?.sent) {
          const keys = unsentDeadlines.map((i) => i.referenceKey);
          await recordSentAlerts(user._id, 'deadline_24h', keys, now);
          summary.sent.push({
            type: 'deadline_24h',
            count: keys.length,
            referenceKeys: keys,
            smtp: delivery.response ? { messageId: delivery.messageId, response: delivery.response } : undefined,
          });
        } else {
          summary.skipped.push({ type: 'deadline_24h', reason: delivery?.reason || 'smtp_skipped' });
        }
      } catch (err) {
        summary.errors.push({ type: 'deadline_24h', message: err.message });
      }
    }
  }

  // ── 2. Attendance Dropping (< 75% or 75%–77% danger zone) ──────────────────
  if (prefs.attendanceDropping) {
    const flaggedSubjects = [];

    for (const subj of subjects) {
      const conducted = subj.totalClasses || 0;
      if (conducted === 0) continue;

      const attended = subj.attendedClasses || 0;
      const threshold = subj.attendanceThreshold || 75;
      const dangerCeiling = Math.max(threshold + 2, ATTENDANCE_DANGER_CEILING);
      const pct = calculatePercentage(attended, conducted);

      if (pct < threshold || pct <= dangerCeiling) {
        const toAttend = calculateClassesToAttend(attended, conducted, threshold);
        const canMiss = calculateClassesCanMiss(attended, conducted, threshold);
        const recoveryMessage = pct < threshold
          ? toAttend.message
          : (canMiss.canMiss === 0
              ? `At the ${threshold}%–${dangerCeiling}% danger zone; missing the next class will drop below ${threshold}%.`
              : `Near threshold (${pct}%); ${canMiss.message}`);

        flaggedSubjects.push({
          referenceKey: `${subj._id}_${threshold}`,
          name: subj.name,
          code: subj.code,
          attendancePct: pct,
          attendedClasses: attended,
          totalClasses: conducted,
          threshold,
          recoveryMessage,
        });
      }
    }

    summary.evaluated.attendanceAlerts = flaggedSubjects.length;

    const unsentSubjects = [];
    for (const s of flaggedSubjects) {
      const dup = await wasRecentlySent(user._id, 'attendance_dropping', s.referenceKey, now);
      if (dup) {
        summary.skipped.push({ type: 'attendance_dropping', referenceKey: s.referenceKey, reason: 'dedup_24h' });
      } else {
        unsentSubjects.push(s);
      }
    }

    if (unsentSubjects.length > 0) {
      try {
        const delivery = await emailSender.sendAttendanceAlertEmail({
          toEmail: user.email,
          userName: user.name,
          subjects: unsentSubjects,
        });
        if (delivery?.sent) {
          const keys = unsentSubjects.map((s) => s.referenceKey);
          await recordSentAlerts(user._id, 'attendance_dropping', keys, now);
          summary.sent.push({
            type: 'attendance_dropping',
            count: keys.length,
            referenceKeys: keys,
            smtp: delivery.response ? { messageId: delivery.messageId, response: delivery.response } : undefined,
          });
        } else {
          summary.skipped.push({ type: 'attendance_dropping', reason: delivery?.reason || 'smtp_skipped' });
        }
      } catch (err) {
        summary.errors.push({ type: 'attendance_dropping', message: err.message });
      }
    }
  }

  // ── 3. 48-hour Conflict Radar Alerts ───────────────────────────────────────
  if (prefs.conflictAlerts) {
    const conflictReport = detectConflicts(tasks, exams, { now });
    if (conflictReport.hasConflict) {
      summary.evaluated.conflicts = 1;
      const clusterIds = [
        ...(conflictReport.tasksInWindow || []).map((t) => String(t._id || t.title || '')),
        ...(conflictReport.examsInWindow || []).map((e) => String(e._id || e.name || '')),
      ]
        .filter(Boolean)
        .sort();
      const referenceKey = (clusterIds.join('_') || 'conflict_cluster').slice(0, 500);

      const dup = await wasRecentlySent(user._id, 'conflict_alert', referenceKey, now);
      if (dup) {
        summary.skipped.push({ type: 'conflict_alert', referenceKey, reason: 'dedup_24h' });
      } else {
        try {
          const delivery = await emailSender.sendConflictAlertEmail({
            toEmail: user.email,
            userName: user.name,
            conflictReport,
          });
          if (delivery?.sent) {
            await recordSentAlerts(user._id, 'conflict_alert', [referenceKey], now);
            summary.sent.push({
              type: 'conflict_alert',
              count: 1,
              referenceKeys: [referenceKey],
              smtp: delivery.response ? { messageId: delivery.messageId, response: delivery.response } : undefined,
            });
          } else {
            summary.skipped.push({ type: 'conflict_alert', reason: delivery?.reason || 'smtp_skipped' });
          }
        } catch (err) {
          summary.errors.push({ type: 'conflict_alert', message: err.message });
        }
      }
    }
  }

  return summary;
}

/**
 * Runs a smart reminder sweep across all active verified users or a single targeted user.
 */
async function runReminderSweep({ userId = null, now = new Date(), emailSender = emailService } = {}) {
  if (!userId && sweepInProgress) {
    return { skipped: true, reason: 'sweep_already_running' };
  }

  if (!userId) sweepInProgress = true;
  try {
    const query = userId ? { _id: userId } : { isActive: true, emailVerified: true };
    const users = await User.find(query).lean();

    const details = [];
    let alertsSent = 0;
    let alertsSkipped = 0;
    const errors = [];

    for (const user of users) {
      try {
        const res = await evaluateUserReminders(user, { now, emailSender });
        details.push(res);
        alertsSent += res.sent.reduce((acc, s) => acc + (s.count || 1), 0);
        alertsSkipped += res.skipped.length;
        if (res.errors.length > 0) {
          errors.push(...res.errors.map((e) => ({ userId: res.userId, ...e })));
        }
      } catch (userErr) {
        console.error(`[ReminderService] Failed evaluating reminders for user ${user._id}:`, userErr.message);
        errors.push({ userId: String(user._id), message: userErr.message });
      }
    }

    return {
      smtpConfigured: emailSender.isEmailConfigured ? emailSender.isEmailConfigured() : true,
      usersEvaluated: users.length,
      alertsSent,
      alertsSkipped,
      errors,
      details,
    };
  } finally {
    if (!userId) sweepInProgress = false;
  }
}

/**
 * Runs an immediate reminder sweep for a single user, serialized per userId so concurrent
 * mutations do not trigger duplicate sends before ReminderLog inserts complete.
 */
function runRemindersForUser(userId, options = {}) {
  if (!userId) return Promise.resolve(null);
  const key = String(userId);
  const prev = userSweepQueue.get(key) || Promise.resolve();

  const nextRun = prev
    .catch(() => {})
    .then(async () => {
      try {
        if (mongoose.connection.readyState !== 1) {
          return null;
        }
        return await runReminderSweep({ userId, ...options });
      } catch (err) {
        console.error(`[ReminderService] Immediate reminder run failed for user ${key}:`, err.message);
        return null;
      }
    });

  const tracked = nextRun.finally(() => {
    if (userSweepQueue.get(key) === tracked) {
      userSweepQueue.delete(key);
    }
  });
  userSweepQueue.set(key, tracked);
  return tracked;
}

/**
 * Schedules a non-blocking smart reminder evaluation after an HTTP response is sent.
 */
function triggerRemindersForUser(userId, options = {}) {
  if (!userId) return;
  setImmediate(() => {
    try {
      const runner = module.exports?.runRemindersForUser || runRemindersForUser;
      void runner(userId, options).catch((err) => {
        console.error(`[ReminderService] Async reminder trigger failed for user ${userId}:`, err.message);
      });
    } catch (err) {
      console.error(`[ReminderService] Failed queuing reminder trigger for user ${userId}:`, err.message);
    }
  });
}

/**
 * Initializes the node-cron hourly smart reminder job if enabled.
 */
function initReminderScheduler() {
  const enabled = String(process.env.ENABLE_SMART_REMINDERS || 'true').trim().toLowerCase() !== 'false';
  if (!enabled) {
    console.log('ℹ️ Smart Reminders scheduler disabled (ENABLE_SMART_REMINDERS=false).');
    return null;
  }

  if (scheduledTask) {
    return scheduledTask;
  }

  let schedule = (process.env.REMINDER_CRON_SCHEDULE || DEFAULT_CRON_SCHEDULE).trim();
  if (!cron.validate(schedule)) {
    console.warn(`⚠️ Invalid REMINDER_CRON_SCHEDULE "${schedule}"; falling back to "${DEFAULT_CRON_SCHEDULE}".`);
    schedule = DEFAULT_CRON_SCHEDULE;
  }

  scheduledTask = cron.schedule(schedule, async () => {
    try {
      const result = await runReminderSweep();
      if (!result.skipped) {
        console.log(
          `⏰ Smart Reminders sweep finished: evaluated=${result.usersEvaluated}, sent=${result.alertsSent}, skipped=${result.alertsSkipped}`
        );
      }
    } catch (err) {
      console.error('[ReminderService] Scheduled sweep error:', err.message);
    }
  });

  console.log(`⏰ Smart Reminders cron scheduled (${schedule})`);
  return scheduledTask;
}

/**
 * Stops the active cron task during graceful shutdown.
 */
function stopReminderScheduler() {
  if (scheduledTask && typeof scheduledTask.stop === 'function') {
    scheduledTask.stop();
    scheduledTask = null;
  }
}

module.exports = {
  DEDUP_WINDOW_MS,
  DEADLINE_WINDOW_MS,
  ATTENDANCE_DANGER_CEILING,
  isDueWithinReminderWindow,
  getEffectivePreferences,
  wasRecentlySent,
  evaluateUserReminders,
  runReminderSweep,
  runRemindersForUser,
  triggerRemindersForUser,
  initReminderScheduler,
  stopReminderScheduler,
};
