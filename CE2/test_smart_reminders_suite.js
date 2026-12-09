/**
 * Smart Reminders Automated Test Suite — CampusFlow AI
 *
 * Verifies:
 *  - Email HTML/text generation & graceful skip when SMTP is unconfigured
 *  - 24-hour deadline detection, <75% & 75–77% attendance danger detection, and 48-hour conflict radar
 *  - ReminderLog 24-hour deduplication preventing repeat spam
 *  - User reminderPreferences opt-out enforcement
 *  - Authenticated POST /api/reminders/run-now & PUT /api/auth/profile preferences endpoints
 */

'use strict';

const assert = require('assert');
const http = require('http');
const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '.env') });

const User = require('./models/User');
const Subject = require('./models/Subject');
const Task = require('./models/Task');
const Exam = require('./models/Exam');
const AttendanceSession = require('./models/AttendanceSession');
const ReminderLog = require('./models/ReminderLog');
const emailService = require('./services/emailService');
const reminderService = require('./services/reminderService');
const authRoutes = require('./routes/authRoutes');
const taskRoutes = require('./routes/taskRoutes');
const examRoutes = require('./routes/examRoutes');
const subjectRoutes = require('./routes/subjectRoutes');
const reminderRoutes = require('./routes/reminderRoutes');
const { errorHandler } = require('./middleware/errorMiddleware');

let passed = 0;
let failed = 0;

async function asyncTest(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}: ${err.message}`);
    failed++;
  }
}

function httpRequest(baseUrl, method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      `${baseUrl}${urlPath}`,
      {
        method,
        headers: {
          ...(payload && {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          }),
          ...headers,
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(raw) });
          } catch {
            resolve({ status: res.statusCode, data: raw });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runSuite() {
  console.log('\n=================================================');
  console.log('🧪 RUNNING SMART REMINDERS TEST SUITE');
  console.log('=================================================\n');

  const createdIds = { users: [], subjects: [], tasks: [], exams: [] };

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/tasks', taskRoutes);
  app.use('/api/exams', examRoutes);
  app.use('/api/subjects', subjectRoutes);
  app.use('/api/reminders', reminderRoutes);
  app.use(errorHandler);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGODB_LOCAL_URI || 'mongodb://127.0.0.1:27017/campusflow');
    }

    await asyncTest('emailService gracefully skips smart reminders when SMTP credentials are missing', async () => {
      const prevUser = process.env.SMTP_USER;
      const prevPass = process.env.SMTP_PASS;
      process.env.SMTP_USER = '';
      process.env.SMTP_PASS = '';
      try {
        const res = await emailService.sendDeadlineReminderEmail({
          toEmail: 'student@chitkara.edu.in',
          userName: 'Student',
          items: [{ title: 'OS Lab', kind: 'Lab', subjectLabel: 'OS', dueAt: new Date(Date.now() + 3600000), priorityLevel: 'HIGH' }],
        });
        assert.strictEqual(res.sent, false);
        assert.strictEqual(res.skipped, true);
        assert.strictEqual(res.reason, 'SMTP_NOT_CONFIGURED');
      } finally {
        if (prevUser === undefined) delete process.env.SMTP_USER;
        else process.env.SMTP_USER = prevUser;
        if (prevPass === undefined) delete process.env.SMTP_PASS;
        else process.env.SMTP_PASS = prevPass;
      }
    });

    const user = await User.create({
      name: 'Reminder Test Student',
      email: `remindertest_${Date.now()}@chitkara.edu.in`,
      password: 'TestPassword123!',
      university: 'Chitkara University',
      course: 'B.Tech CSE',
      semester: 5,
      emailVerified: true,
    });
    createdIds.users.push(user._id);

    const subjShortage = await Subject.create({
      user: user._id,
      name: 'Operating Systems',
      code: 'CS301',
      credits: 4,
      totalClasses: 20,
      attendedClasses: 14, // 70% (< 75%)
      attendanceThreshold: 75,
    });
    const subjDanger = await Subject.create({
      user: user._id,
      name: 'Computer Networks',
      code: 'CS302',
      credits: 3,
      totalClasses: 25,
      attendedClasses: 19, // 76% (75%–77% danger zone)
      attendanceThreshold: 75,
    });
    createdIds.subjects.push(subjShortage._id, subjDanger._id);

    const now = new Date(2026, 11, 9, 14, 0, 0, 0);
    const in12h = new Date(now.getTime() + 12 * 60 * 60 * 1000);
    const in18h = new Date(now.getTime() + 18 * 60 * 60 * 1000);
    const in44h = new Date(now.getTime() + 44 * 60 * 60 * 1000);

    const t1 = await Task.create({
      user: user._id,
      subject: subjShortage._id,
      title: 'OS Scheduling Assignment',
      type: 'Assignment',
      deadline: in12h,
      estimatedHours: 4,
      academicWeight: 'High',
      difficulty: 'Hard',
    });
    const t2 = await Task.create({
      user: user._id,
      subject: subjDanger._id,
      title: 'CN Socket Lab',
      type: 'Lab',
      deadline: in18h,
      estimatedHours: 3,
    });
    const exam1 = await Exam.create({
      user: user._id,
      subject: subjShortage._id,
      name: 'OS Mid-Term Exam',
      date: in44h,
      difficulty: 'Hard',
    });
    createdIds.tasks.push(t1._id, t2._id);
    createdIds.exams.push(exam1._id);

    const capturedEmails = [];
    const mockEmailSender = {
      isEmailConfigured: () => true,
      sendDeadlineReminderEmail: async (payload) => { capturedEmails.push({ type: 'deadline_24h', ...payload }); return { sent: true }; },
      sendAttendanceAlertEmail: async (payload) => { capturedEmails.push({ type: 'attendance_dropping', ...payload }); return { sent: true }; },
      sendConflictAlertEmail: async (payload) => { capturedEmails.push({ type: 'conflict_alert', ...payload }); return { sent: true }; },
    };

    await asyncTest('evaluateUserReminders detects 24h deadlines, <75%/danger attendance, and 48h conflicts', async () => {
      const result = await reminderService.evaluateUserReminders(user.toObject(), { now, emailSender: mockEmailSender });

      assert.strictEqual(result.evaluated.deadlines24h, 2);
      assert.strictEqual(result.evaluated.attendanceAlerts, 2);
      assert.strictEqual(result.evaluated.conflicts, 1);
      assert.strictEqual(capturedEmails.length, 3);

      const attEmail = capturedEmails.find((e) => e.type === 'attendance_dropping');
      assert.strictEqual(attEmail.subjects.length, 2);
      const osSubj = attEmail.subjects.find((s) => s.code === 'CS301');
      assert.ok(osSubj.recoveryMessage.includes('4'));
    });

    await asyncTest('ReminderLog prevents duplicate alerts within 24-hour window', async () => {
      capturedEmails.length = 0;
      const secondRun = await reminderService.evaluateUserReminders(user.toObject(), { now, emailSender: mockEmailSender });

      assert.strictEqual(capturedEmails.length, 0);
      assert.strictEqual(secondRun.sent.length, 0);
      assert.ok(secondRun.skipped.some((s) => s.reason === 'dedup_24h'));
    });

    await asyncTest('isDueWithinReminderWindow includes today and tomorrow date-only items while excluding yesterday and 3+ days away', async () => {
      const earlyToday = new Date(2026, 11, 9, 1, 37, 0, 0);
      const laterToday = new Date(2026, 11, 9, 10, 0, 0, 0);
      const utcMidnightToday = new Date(Date.UTC(2026, 11, 9, 0, 0, 0, 0));
      const localMidnightToday = new Date(2026, 11, 9, 0, 0, 0, 0);
      const utcMidnightTomorrow = new Date(Date.UTC(2026, 11, 10, 0, 0, 0, 0));
      const yesterdayUtc = new Date(Date.UTC(2026, 11, 8, 0, 0, 0, 0));
      const yesterdayBeforeMidnight = new Date(localMidnightToday.getTime() - 1000);
      const threeDaysLaterUtc = new Date(Date.UTC(2026, 11, 12, 0, 0, 0, 0));

      assert.strictEqual(reminderService.isDueWithinReminderWindow(utcMidnightToday, earlyToday), true);
      assert.strictEqual(reminderService.isDueWithinReminderWindow(utcMidnightTomorrow, earlyToday), true);
      assert.strictEqual(reminderService.isDueWithinReminderWindow(utcMidnightToday, laterToday), true);
      assert.strictEqual(reminderService.isDueWithinReminderWindow(localMidnightToday, laterToday), true);
      assert.strictEqual(reminderService.isDueWithinReminderWindow(utcMidnightTomorrow, laterToday), true);
      assert.strictEqual(reminderService.isDueWithinReminderWindow(yesterdayUtc, laterToday), false);
      assert.strictEqual(reminderService.isDueWithinReminderWindow(yesterdayBeforeMidnight, laterToday), false);
      assert.strictEqual(reminderService.isDueWithinReminderWindow(threeDaysLaterUtc, laterToday), false);
    });

    await asyncTest('evaluateUserReminders includes same-day Exam and Due-tomorrow Task in deadline_24h and conflict_alert', async () => {
      const earlyToday = new Date(2026, 11, 9, 1, 37, 0, 0);
      const afternoonToday = new Date(2026, 11, 9, 14, 0, 0, 0);
      const utcMidnightToday = new Date(Date.UTC(2026, 11, 9, 0, 0, 0, 0));
      const utcMidnightTomorrow = new Date(Date.UTC(2026, 11, 10, 0, 0, 0, 0));
      const yesterdayUtc = new Date(Date.UTC(2026, 11, 8, 0, 0, 0, 0));

      const todayUser = await User.create({
        name: 'Today Exam Student',
        email: `todayexam_${Date.now()}@chitkara.edu.in`,
        password: 'TestPassword123!',
        university: 'Chitkara University',
        course: 'B.Tech CSE',
        semester: 5,
        emailVerified: true,
      });
      createdIds.users.push(todayUser._id);

      const todayExam = await Exam.create({
        user: todayUser._id,
        subject: subjShortage._id,
        name: 'end term',
        date: utcMidnightToday,
        status: 'Upcoming',
        difficulty: 'Medium',
      });
      const tomorrowTask = await Task.create({
        user: todayUser._id,
        subject: subjDanger._id,
        title: 'assignment 1',
        type: 'Assignment',
        deadline: utcMidnightTomorrow,
        estimatedHours: 2,
      });
      const yesterdayExam = await Exam.create({
        user: todayUser._id,
        subject: subjShortage._id,
        name: 'Yesterday Stale Exam',
        date: yesterdayUtc,
        status: 'Upcoming',
      });
      createdIds.exams.push(todayExam._id, yesterdayExam._id);
      createdIds.tasks.push(tomorrowTask._id);

      const localCaptured = [];
      const localMockSender = {
        isEmailConfigured: () => true,
        sendDeadlineReminderEmail: async (payload) => { localCaptured.push({ type: 'deadline_24h', ...payload }); return { sent: true, messageId: 'msg-today-1', response: '250 OK' }; },
        sendAttendanceAlertEmail: async (payload) => { localCaptured.push({ type: 'attendance_dropping', ...payload }); return { sent: true }; },
        sendConflictAlertEmail: async (payload) => { localCaptured.push({ type: 'conflict_alert', ...payload }); return { sent: true, messageId: 'msg-conflict-1', response: '250 OK' }; },
      };

      // Verify early morning (01:37 AM): 10 Dec task is >24h away in raw hours but is Due tomorrow
      const earlyRes = await reminderService.evaluateUserReminders(todayUser.toObject(), { now: earlyToday, emailSender: localMockSender });
      assert.strictEqual(earlyRes.evaluated.deadlines24h, 2);
      assert.strictEqual(earlyRes.evaluated.conflicts, 1);

      const deadlineMail = localCaptured.find((e) => e.type === 'deadline_24h');
      assert.ok(deadlineMail);
      const titles = deadlineMail.items.map((item) => item.title);
      assert.ok(titles.includes('end term'));
      assert.ok(titles.includes('assignment 1'));
      assert.ok(!titles.includes('Yesterday Stale Exam'));

      const conflictMail = localCaptured.find((e) => e.type === 'conflict_alert');
      assert.ok(conflictMail);
      assert.strictEqual(conflictMail.conflictReport.examsInWindow.length, 1);
      assert.strictEqual(conflictMail.conflictReport.tasksInWindow.length, 1);

      // Verify later in the day (14:00 PM) when 9 Dec UTC midnight is already past now
      const afternoonUser = await User.create({
        name: 'Afternoon Check Student',
        email: `afternoon_${Date.now()}@chitkara.edu.in`,
        password: 'TestPassword123!',
        university: 'Chitkara University',
        course: 'B.Tech CSE',
        semester: 5,
        emailVerified: true,
      });
      createdIds.users.push(afternoonUser._id);
      const aftExam = await Exam.create({
        user: afternoonUser._id,
        subject: subjShortage._id,
        name: 'end term afternoon',
        date: utcMidnightToday,
        status: 'Upcoming',
      });
      const aftTask = await Task.create({
        user: afternoonUser._id,
        subject: subjDanger._id,
        title: 'assignment afternoon',
        type: 'Assignment',
        deadline: utcMidnightTomorrow,
        estimatedHours: 2,
      });
      createdIds.exams.push(aftExam._id);
      createdIds.tasks.push(aftTask._id);

      const afternoonRes = await reminderService.evaluateUserReminders(afternoonUser.toObject(), { now: afternoonToday, emailSender: localMockSender });
      assert.strictEqual(afternoonRes.evaluated.deadlines24h, 2);
      assert.strictEqual(afternoonRes.evaluated.conflicts, 1);
    });

    await asyncTest('PUT /api/auth/profile updates reminderPreferences and respects opt-out', async () => {
      const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
      const putRes = await httpRequest(
        baseUrl,
        'PUT',
        '/api/auth/profile',
        { reminderPreferences: { enabled: false, deadline24h: false, attendanceDropping: true, conflictAlerts: true } },
        { Authorization: `Bearer ${token}` }
      );
      assert.strictEqual(putRes.status, 200);
      assert.strictEqual(putRes.data.data.user.reminderPreferences.enabled, false);
      assert.strictEqual(putRes.data.data.user.reminderPreferences.deadline24h, false);

      const updatedUser = await User.findById(user._id).lean();
      const disabledRun = await reminderService.evaluateUserReminders(updatedUser, { now, emailSender: mockEmailSender });
      assert.strictEqual(disabledRun.sent.length, 0);
      assert.ok(disabledRun.skipped.some((s) => s.reason === 'disabled_or_inactive'));
    });

    await asyncTest('POST /api/reminders/run-now requires auth and returns structured summary', async () => {
      const unauth = await httpRequest(baseUrl, 'POST', '/api/reminders/run-now', {});
      assert.strictEqual(unauth.status, 401);

      const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
      const res = await httpRequest(baseUrl, 'POST', '/api/reminders/run-now', {}, {
        Authorization: `Bearer ${token}`,
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.success, true);
      assert.ok('alertsSent' in res.data.data);
      assert.ok('alertsSkipped' in res.data.data);
    });

    await asyncTest('initReminderScheduler validates schedule and stops cleanly', async () => {
      const task = reminderService.initReminderScheduler();
      assert.ok(task);
      reminderService.stopReminderScheduler();
    });

    await asyncTest('ReminderLog uses item-specific dedup keys so brand-new items and conflict clusters never collide', async () => {
      const fixedNow = new Date(2026, 11, 9, 10, 0, 0, 0);
      const keyUser = await User.create({
        name: 'Dedup Keys Student',
        email: `dedupkeys_${Date.now()}@chitkara.edu.in`,
        password: 'TestPassword123!',
        university: 'Chitkara University',
        course: 'B.Tech CSE',
        semester: 5,
        emailVerified: true,
      });
      createdIds.users.push(keyUser._id);

      const keySubj = await Subject.create({
        user: keyUser._id,
        name: 'Database Systems',
        code: 'CS401',
        credits: 4,
        totalClasses: 20,
        attendedClasses: 14,
        attendanceThreshold: 75,
      });
      createdIds.subjects.push(keySubj._id);

      const firstTask = await Task.create({
        user: keyUser._id,
        subject: keySubj._id,
        title: 'Task Alpha',
        type: 'Assignment',
        deadline: new Date(Date.UTC(2026, 11, 9, 0, 0, 0, 0)),
        estimatedHours: 2,
      });
      const firstExam = await Exam.create({
        user: keyUser._id,
        subject: keySubj._id,
        name: 'Exam Alpha',
        date: new Date(Date.UTC(2026, 11, 10, 0, 0, 0, 0)),
        status: 'Upcoming',
      });
      createdIds.tasks.push(firstTask._id);
      createdIds.exams.push(firstExam._id);

      const keyCaptured = [];
      const keyMockSender = {
        isEmailConfigured: () => true,
        sendDeadlineReminderEmail: async (payload) => { keyCaptured.push({ type: 'deadline_24h', ...payload }); return { sent: true }; },
        sendAttendanceAlertEmail: async (payload) => { keyCaptured.push({ type: 'attendance_dropping', ...payload }); return { sent: true }; },
        sendConflictAlertEmail: async (payload) => { keyCaptured.push({ type: 'conflict_alert', ...payload }); return { sent: true }; },
      };

      const run1 = await reminderService.evaluateUserReminders(keyUser.toObject(), { now: fixedNow, emailSender: keyMockSender });
      const dlSent1 = run1.sent.find((s) => s.type === 'deadline_24h');
      const attSent1 = run1.sent.find((s) => s.type === 'attendance_dropping');
      const confSent1 = run1.sent.find((s) => s.type === 'conflict_alert');

      assert.ok(dlSent1.referenceKeys.includes(`task_${firstTask._id}`));
      assert.ok(dlSent1.referenceKeys.includes(`exam_${firstExam._id}`));
      assert.ok(attSent1.referenceKeys.includes(`${keySubj._id}_75`));

      const expectedSortedPair = [String(firstTask._id), String(firstExam._id)].sort().join('_');
      assert.strictEqual(confSent1.referenceKeys[0], expectedSortedPair);

      // Add a brand-new task today — should NOT be blocked by earlier alerts
      const secondTask = await Task.create({
        user: keyUser._id,
        subject: keySubj._id,
        title: 'Task Beta',
        type: 'Quiz',
        deadline: new Date(Date.UTC(2026, 11, 9, 0, 0, 0, 0)),
        estimatedHours: 1,
      });
      createdIds.tasks.push(secondTask._id);

      const run2 = await reminderService.evaluateUserReminders(keyUser.toObject(), { now: fixedNow, emailSender: keyMockSender });
      const dlSent2 = run2.sent.find((s) => s.type === 'deadline_24h');
      const confSent2 = run2.sent.find((s) => s.type === 'conflict_alert');

      assert.deepStrictEqual(dlSent2.referenceKeys, [`task_${secondTask._id}`]);
      const expectedSortedTriple = [String(firstTask._id), String(firstExam._id), String(secondTask._id)].sort().join('_');
      assert.strictEqual(confSent2.referenceKeys[0], expectedSortedTriple);
    });

    await asyncTest('CRUD controllers trigger non-blocking immediate reminder evaluation after sending response', async () => {
      const trigUser = await User.create({
        name: 'Immediate Trigger Student',
        email: `immediatetrig_${Date.now()}@chitkara.edu.in`,
        password: 'TestPassword123!',
        university: 'Chitkara University',
        course: 'B.Tech CSE',
        semester: 5,
        emailVerified: true,
      });
      createdIds.users.push(trigUser._id);

      const trigSubj = await Subject.create({
        user: trigUser._id,
        name: 'Software Engineering',
        code: 'CS402',
        credits: 3,
        totalClasses: 20,
        attendedClasses: 18, // 90% safe initially
        attendanceThreshold: 75,
      });
      createdIds.subjects.push(trigSubj._id);

      const token = jwt.sign({ id: trigUser._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
      const headers = { Authorization: `Bearer ${token}` };

      const triggeredEmails = [];
      const mockTriggerSender = {
        isEmailConfigured: () => true,
        sendDeadlineReminderEmail: async (payload) => { triggeredEmails.push({ type: 'deadline_24h', ...payload }); return { sent: true }; },
        sendAttendanceAlertEmail: async (payload) => { triggeredEmails.push({ type: 'attendance_dropping', ...payload }); return { sent: true }; },
        sendConflictAlertEmail: async (payload) => { triggeredEmails.push({ type: 'conflict_alert', ...payload }); return { sent: true }; },
      };

      const origRunner = reminderService.runRemindersForUser;
      const runPromises = [];
      let callCount = 0;

      reminderService.runRemindersForUser = (userId, options = {}) => {
        callCount += 1;
        const p = origRunner(userId, { ...options, emailSender: mockTriggerSender });
        runPromises.push(p);
        return p;
      };

      const waitForTriggers = async () => {
        await new Promise((r) => setTimeout(r, 40));
        await Promise.all(runPromises);
      };

      try {
        const dNow = new Date();
        const todayIso = `${dNow.getFullYear()}-${String(dNow.getMonth() + 1).padStart(2, '0')}-${String(dNow.getDate()).padStart(2, '0')}`;

        // 1. POST /api/tasks (due today -> immediate deadline_24h)
        const taskRes = await httpRequest(baseUrl, 'POST', '/api/tasks', {
          title: 'Immediate Trigger Task',
          subject: trigSubj._id,
          type: 'Assignment',
          deadline: todayIso,
          estimatedHours: 2,
        }, headers);
        assert.strictEqual(taskRes.status, 201);
        createdIds.tasks.push(taskRes.data.data._id);
        await waitForTriggers();
        assert.ok(triggeredEmails.some((e) => e.type === 'deadline_24h' && e.items.some((i) => i.title === 'Immediate Trigger Task')));

        // 2. POST /api/exams (due today -> immediate deadline_24h for exam + conflict_alert)
        const examRes = await httpRequest(baseUrl, 'POST', '/api/exams', {
          name: 'Immediate Trigger Exam',
          subject: trigSubj._id,
          date: todayIso,
        }, headers);
        assert.strictEqual(examRes.status, 201);
        createdIds.exams.push(examRes.data.data._id);
        await waitForTriggers();
        assert.ok(triggeredEmails.some((e) => e.type === 'deadline_24h' && e.items.some((i) => i.title === 'Immediate Trigger Exam')));
        assert.ok(triggeredEmails.some((e) => e.type === 'conflict_alert'));

        // 3. PUT /api/subjects/:id (attendance drop -> immediate attendance_dropping)
        const subjRes = await httpRequest(baseUrl, 'PUT', `/api/subjects/${trigSubj._id}`, {
          totalClasses: 20,
          attendedClasses: 14, // 70% < 75%
        }, headers);
        assert.strictEqual(subjRes.status, 200);
        await waitForTriggers();
        assert.ok(triggeredEmails.some((e) => e.type === 'attendance_dropping' && e.subjects.some((s) => s.code === 'CS402')));

        // 4. PUT /api/tasks/:id, PUT /api/exams/:id, POST /api/subjects/:id/attendance also trigger
        const putTaskRes = await httpRequest(baseUrl, 'PUT', `/api/tasks/${taskRes.data.data._id}`, { estimatedHours: 3 }, headers);
        assert.strictEqual(putTaskRes.status, 200);
        const putExamRes = await httpRequest(baseUrl, 'PUT', `/api/exams/${examRes.data.data._id}`, { difficulty: 'Hard' }, headers);
        assert.strictEqual(putExamRes.status, 200);
        const markRes = await httpRequest(baseUrl, 'POST', `/api/subjects/${trigSubj._id}/attendance`, { status: 'ABSENT' }, headers);
        assert.strictEqual(markRes.status, 201);
        await waitForTriggers();

        assert.strictEqual(callCount, 6);
      } finally {
        reminderService.runRemindersForUser = origRunner;
      }
    });
  } finally {
    reminderService.stopReminderScheduler();
    await ReminderLog.deleteMany({ userId: { $in: createdIds.users } }).catch(() => {});
    await AttendanceSession.deleteMany({ user: { $in: createdIds.users } }).catch(() => {});
    await Task.deleteMany({ _id: { $in: createdIds.tasks } }).catch(() => {});
    await Exam.deleteMany({ _id: { $in: createdIds.exams } }).catch(() => {});
    await Subject.deleteMany({ _id: { $in: createdIds.subjects } }).catch(() => {});
    await User.deleteMany({ _id: { $in: createdIds.users } }).catch(() => {});
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    await new Promise((resolve) => server.close(resolve));
  }

  console.log('\n-------------------------------------------------');
  console.log(`TOTAL PASSED: ${passed}`);
  console.log(`TOTAL FAILED: ${failed}`);
  console.log('-------------------------------------------------\n');

  process.exit(failed > 0 ? 1 : 0);
}

runSuite().catch((err) => {
  console.error('Fatal error in Smart Reminders suite:', err);
  process.exit(1);
});
