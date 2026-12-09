/**
 * AI Datesheet & Syllabus Autopilot Automated Test Suite — CampusFlow AI
 *
 * Verifies:
 *  - Sanitization & date validation (invalid dates flagged cleanly, schema bounds enforced)
 *  - Multipart upload middleware (10MB limit, PDF/PNG/JPG/WEBP check, malformed JSON error)
 *  - Bulk workspace import (Subject upsert by code, Exam & Task creation, non-blocking reminder trigger)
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
const Exam = require('./models/Exam');
const Task = require('./models/Task');
const ReminderLog = require('./models/ReminderLog');
const aiRoutes = require('./routes/aiRoutes');
const documentParserService = require('./services/documentParserService');
const reminderService = require('./services/reminderService');
const { errorHandler } = require('./middleware/errorMiddleware');

let passed = 0;
let failed = 0;

function syncTest(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}: ${err.message}`);
    failed++;
  }
}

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

function httpJson(baseUrl, method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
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
        res.on('data', (c) => { raw += c; });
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

function httpMultipart(baseUrl, urlPath, { fieldName = 'document', filename, mimeType, buffer }, headers = {}) {
  return new Promise((resolve, reject) => {
    const boundary = `----AutopilotBoundary${Date.now()}`;
    const head = Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    const body = Buffer.concat([head, buffer, tail]);

    const req = http.request(
      `${baseUrl}${urlPath}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': body.length,
          ...headers,
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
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
    req.write(body);
    req.end();
  });
}

async function runSuite() {
  console.log('\n=================================================');
  console.log('🧪 RUNNING AI AUTOPILOT TEST SUITE');
  console.log('=================================================\n');

  const createdIds = { users: [], subjects: [], exams: [], tasks: [] };

  const app = express();
  app.use(express.json());
  app.use('/api/ai', aiRoutes);
  app.use(errorHandler);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    syncTest('sanitizeExtractedData clamps defaults and flags invalid dates cleanly', () => {
      const sanitized = documentParserService.sanitizeExtractedData({
        subjects: [
          { name: 'Operating Systems', code: ' cs301 ', branch: 'CSE', semester: '5', credits: null, targetAttendance: null },
          { name: 'Operating Systems Duplicate', code: 'CS301', branch: 'CSE-AIML/UCA Specialization/iOS Specialization', credits: 9, targetAttendance: 120 },
          { name: 'Discrete Mathematics', code: '', branch: 'CSE', semester: '3', credits: 0, targetAttendance: 80 },
          { name: ' discrete mathematics ', code: '', credits: 4 },
        ],
        exams: [
          { title: 'OS End Term', subjectCode: 'cs301', subjectName: 'Operating Systems', branch: 'CSE-AIML/UCA Specialization/iOS Specialization', semester: '5', session: 'Morning', date: '18/12/2026', totalMarks: null, priority: 'critical' },
          { title: 'Bad Date Exam', subjectCode: 'CS301', date: '2026-02-30', priority: 'LOW' },
        ],
        tasks: [
          { title: 'Socket Practical', subjectCode: 'NET', dueDate: '12 Dec', type: 'practical viva', priority: 'hard', estimatedHours: 0.1 },
          { title: 'Syllabus Unit 1 Topic', subjectCode: '', dueDate: null, type: 'homework' },
        ],
        attendanceUpdates: [
          { subjectCode: 'CS301', subjectName: 'Operating Systems', attendedClasses: 22, totalClasses: 20 },
          { subjectCode: '', subjectName: 'Networks', attendedClasses: 14, totalClasses: 20 },
        ],
      }, new Date(2026, 11, 9));

      assert.strictEqual(sanitized.subjects.length, 2);
      assert.strictEqual(sanitized.subjects[0].code, 'CS301');
      assert.strictEqual(sanitized.subjects[0].branch, 'CSE / CSE-AIML / UCA Specialization / iOS Specialization');
      assert.strictEqual(sanitized.subjects[0].semester, '5');
      assert.strictEqual(sanitized.subjects[0].credits, 3);
      assert.strictEqual(sanitized.subjects[0].targetAttendance, 75);
      assert.strictEqual(sanitized.subjects[1].code, '');
      assert.strictEqual(sanitized.subjects[1].credits, 1);

      assert.strictEqual(sanitized.exams[0].dateValid, true);
      assert.strictEqual(sanitized.exams[0].date, '2026-12-18');
      assert.strictEqual(sanitized.exams[0].branch, 'CSE-AIML/UCA Specialization/iOS Specialization');
      assert.strictEqual(sanitized.exams[0].session, 'Morning');
      assert.strictEqual(sanitized.exams[0].totalMarks, 100);
      assert.strictEqual(sanitized.exams[0].priority, 'HIGH');
      assert.strictEqual(sanitized.exams[1].dateValid, false);
      assert.strictEqual(sanitized.exams[1].date, null);

      assert.strictEqual(sanitized.tasks[0].type, 'Lab');
      assert.strictEqual(sanitized.tasks[0].dueDate, '2026-12-12');
      assert.strictEqual(sanitized.tasks[0].estimatedHours, 0.5);
      assert.strictEqual(sanitized.tasks[1].dueDateValid, false);
      assert.strictEqual(sanitized.tasks[1].dueDate, null);
      assert.strictEqual(sanitized.tasks[1].type, 'Assignment');
      assert.strictEqual(sanitized.attendanceUpdates.length, 2);
      assert.strictEqual(sanitized.attendanceUpdates[0].attendedClasses, 20);
      assert.strictEqual(sanitized.attendanceUpdates[1].attendedClasses, 14);
      assert.strictEqual(sanitized.documentType, 'attendance');
      assert.ok(sanitized.warnings.length >= 2);
    });

    syncTest('safeParseGeminiJSON strips fences and recovers complete objects from truncated JSON output', () => {
      const truncatedPayload = [
        '```json',
        '{',
        '  "subjects": [',
        '    {"code":"CS301","name":"DBMS {Core}","branch":"CSE","semester":"5","credits":4,"targetAttendance":75},',
        '    {"code":"EC201","name":"Signals \\"DSP\\"","branch":"ECE","semester":"3","credits":3,"targetAttendance":75}',
        '  ],',
        '  "exams": [',
        '    {"title":"DBMS End Term","subjectCode":"CS301","subjectName":"DBMS","branch":"CSE","semester":"5","session":"Morning","date":"2026-12-15","totalMarks":100,"priority":"High"},',
        '    {"title":"Cut Off Exam Mid Way","subjectCode":"EC201","da',
      ].join('\n');

      const res = documentParserService.safeParseGeminiJSON(truncatedPayload);
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.recovered, true);
      assert.strictEqual(res.data.subjects.length, 2);
      assert.strictEqual(res.data.exams.length, 1);
      assert.strictEqual(res.data.exams[0].title, 'DBMS End Term');
      assert.strictEqual(res.data.tasks.length, 0);
    });

    await asyncTest('parseDocument uses high maxOutputTokens, supports focusFilter, normalizes mime, and recovers errors', async () => {
      let seenMime = null;
      let seenPrompt = '';
      const mockAi = {
        models: {
          generateContent: async ({ contents, config }) => {
            seenMime = contents[0].parts[0].inlineData.mimeType;
            seenPrompt = config.systemInstruction;
            assert.strictEqual(config.maxOutputTokens, 16384);
            assert.strictEqual(config.temperature, 0.1);
            assert.strictEqual(config.responseMimeType, 'application/json');
            return {
              candidates: [{ finishReason: 'STOP' }],
              text: '```json\n{"documentType":"datesheet","subjects":[{"name":"Compiler Design","code":"CS410","credits":4,"targetAttendance":75}],"attendanceUpdates":[],"exams":[{"title":"Mid Sem","subjectCode":"CS410","subjectName":"Compiler Design","branch":"CSE-AIML / UCA Specialization","group":"group ds","session":"Session 1 (09:30 am - 11:30 am)","date":"2026-12-15","totalMarks":50,"priority":"HIGH"}],"tasks":[]}\n```',
            };
          },
        },
      };

      const parsed = await documentParserService.parseDocument(
        {
          file: {
            originalname: 'datesheet_photo.jpg',
            mimetype: 'image/jpg',
            buffer: Buffer.from([255, 216, 255]),
          },
          focusFilter: 'CSE-AIML 5th Sem',
        },
        { aiClient: mockAi }
      );

      assert.strictEqual(seenMime, 'image/jpeg');
      assert.ok(seenPrompt.includes('CSE-AIML 5th Sem'));
      assert.strictEqual(parsed.documentType, 'datesheet');
      assert.strictEqual(parsed.mimeType, 'image/jpeg');
      assert.strictEqual(parsed.truncated, false);
      assert.strictEqual(parsed.subjects.length, 1);
      assert.strictEqual(parsed.exams[0].title, 'Mid Sem');
      assert.strictEqual(parsed.exams[0].date, '2026-12-15');

      const badAi = { models: { generateContent: async () => ({ text: 'NOT JSON AT ALL' }) } };
      let caught = null;
      try {
        await documentParserService.parseDocument(
          { file: { originalname: 'img.png', mimetype: 'image/png', buffer: Buffer.from([1, 2, 3]) } },
          { aiClient: badAi }
        );
      } catch (e) {
        caught = e;
      }
      assert.strictEqual(caught?.statusCode, 422);

      const errAi = {
        models: {
          generateContent: async () => {
            const err = new Error('Unable to process input image due to corrupt header');
            err.status = 400;
            throw err;
          },
        },
      };
      let rejectedErr = null;
      try {
        await documentParserService.parseDocument(
          { file: { originalname: 'corrupt.webp', mimetype: 'image/webp', buffer: Buffer.from([1, 2]) } },
          { aiClient: errAi }
        );
      } catch (e) {
        rejectedErr = e;
      }
      assert.strictEqual(rejectedErr?.statusCode, 400);
      assert.ok(rejectedErr?.message.includes('corrupt header'));
    });

    await mongoose.connect(process.env.MONGODB_LOCAL_URI || 'mongodb://127.0.0.1:27017/campusflow');

    const user = await User.create({
      name: 'Autopilot Test User',
      email: `autopilot_${Date.now()}@chitkara.edu.in`,
      password: 'TestPassword123!',
      university: 'Chitkara University',
      course: 'B.Tech CSE',
      semester: 5,
      emailVerified: true,
    });
    createdIds.users.push(user._id);

    const existingSubj = await Subject.create({
      user: user._id,
      name: 'Old Subject Name',
      code: 'CS301',
      credits: 3,
      attendanceThreshold: 75,
    });
    createdIds.subjects.push(existingSubj._id);

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const authHeaders = { Authorization: `Bearer ${token}` };

    await asyncTest('POST /api/ai/parse-document enforces auth, MIME allowlist, 15MB limit, and invokes parser', async () => {
      const unauth = await httpJson(baseUrl, 'POST', '/api/ai/parse-document', {});
      assert.strictEqual(unauth.status, 401);

      const badType = await httpMultipart(
        baseUrl,
        '/api/ai/parse-document',
        { filename: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') },
        authHeaders
      );
      assert.strictEqual(badType.status, 400);

      const tooBig = await httpMultipart(
        baseUrl,
        '/api/ai/parse-document',
        { filename: 'huge.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(15 * 1024 * 1024 + 5) },
        authHeaders
      );
      assert.strictEqual(tooBig.status, 400);
      assert.ok(tooBig.data.message.includes('15MB'));

      const origParse = documentParserService.parseDocument;
      documentParserService.parseDocument = async ({ file, focusFilter }) => ({
        documentType: 'attendance',
        subjects: [{ name: 'Operating Systems', code: 'CS301', credits: 4, targetAttendance: 75 }],
        attendanceUpdates: [{ subjectCode: 'CS301', subjectName: 'Operating Systems', attendedClasses: 14, totalClasses: 20 }],
        exams: [{ title: 'OS End Term', subjectCode: 'CS301', subjectName: 'Operating Systems', date: '2026-12-10', dateValid: true, flagReason: '', totalMarks: 100, priority: 'HIGH' }],
        tasks: [{ title: 'Lab File', subjectCode: 'CS301', subjectName: 'Operating Systems', dueDate: '2026-12-09', dueDateValid: true, flagReason: '', type: 'Lab', priority: 'HIGH', estimatedHours: 3 }],
        warnings: focusFilter ? [] : [],
        model: 'mock-gemini',
        fileName: file.originalname,
        mimeType: file.mimetype,
      });

      try {
        const okRes = await httpMultipart(
          baseUrl,
          '/api/ai/parse-document',
          { filename: 'datesheet.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71]) },
          authHeaders
        );
        assert.strictEqual(okRes.status, 200);
        assert.strictEqual(okRes.data.success, true);
        assert.strictEqual(okRes.data.data.exams.length, 1);
      } finally {
        documentParserService.parseDocument = origParse;
      }
    });

    await asyncTest('POST /api/ai/import-extracted syncs subjects, fuzzy-matched attendanceUpdates, exams, tasks, and triggers alerts', async () => {
      const triggered = [];
      const origRunner = reminderService.runRemindersForUser;
      const runPromises = [];
      const mockSender = {
        isEmailConfigured: () => true,
        sendDeadlineReminderEmail: async (p) => { triggered.push({ type: 'deadline_24h', ...p }); return { sent: true }; },
        sendAttendanceAlertEmail: async (p) => { triggered.push({ type: 'attendance_dropping', ...p }); return { sent: true }; },
        sendConflictAlertEmail: async (p) => { triggered.push({ type: 'conflict_alert', ...p }); return { sent: true }; },
      };

      reminderService.runRemindersForUser = (uid, opts = {}) => {
        const p = origRunner(uid, { ...opts, emailSender: mockSender });
        runPromises.push(p);
        return p;
      };

      try {
        const today = new Date();
        const todayYmd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

        const importRes = await httpJson(
          baseUrl,
          'POST',
          '/api/ai/import-extracted',
          {
            subjects: [
              { name: 'Operating Systems Updated', code: 'CS301', credits: 4, targetAttendance: 80 },
              { name: 'Artificial Intelligence', code: 'AI201', credits: 3, targetAttendance: 75 },
            ],
            attendanceUpdates: [
              { subjectCode: '', subjectName: 'Operating Systems Upd', attendedClasses: 14, totalClasses: 20 },
              { subjectCode: 'NALR401', subjectName: 'Natural Language Reasoning', attendedClasses: 18, totalClasses: 20 },
            ],
            exams: [
              { title: 'OS End Term Exam', subjectCode: 'CS301', subjectName: 'Operating Systems Updated', date: todayYmd, totalMarks: 100, priority: 'HIGH' },
              { title: 'Invalid Exam Skipped', subjectCode: 'AI201', subjectName: 'Artificial Intelligence', date: 'bad-date', totalMarks: 50, priority: 'MEDIUM' },
            ],
            tasks: [
              { title: 'AI Lab Report', subjectCode: 'AI201', subjectName: 'Artificial Intelligence', dueDate: todayYmd, type: 'Lab', priority: 'HIGH', estimatedHours: 4 },
            ],
          },
          authHeaders
        );

        assert.strictEqual(importRes.status, 201);
        assert.strictEqual(importRes.data.success, true);
        assert.strictEqual(importRes.data.data.summary.subjectsCreated, 2);
        assert.strictEqual(importRes.data.data.summary.subjectsUpdated, 1);
        assert.strictEqual(importRes.data.data.summary.attendanceUpdated, 2);
        assert.strictEqual(importRes.data.data.summary.examsCreated, 1);
        assert.strictEqual(importRes.data.data.summary.tasksCreated, 1);
        assert.strictEqual(importRes.data.data.summary.skippedCount, 1);

        for (const s of importRes.data.data.subjects) createdIds.subjects.push(s._id);
        for (const a of importRes.data.data.attendanceUpdates) createdIds.subjects.push(a._id);
        for (const e of importRes.data.data.exams) createdIds.exams.push(e._id);
        for (const t of importRes.data.data.tasks) createdIds.tasks.push(t._id);

        const userSubjs = await Subject.find({ user: user._id });
        assert.strictEqual(userSubjs.length, 3);
        const cs301 = userSubjs.find((s) => s.code === 'CS301');
        assert.strictEqual(cs301.name, 'Operating Systems Updated');
        assert.strictEqual(cs301.credits, 4);
        assert.strictEqual(cs301.attendedClasses, 14);
        assert.strictEqual(cs301.totalClasses, 20);

        const nalr = userSubjs.find((s) => s.code === 'NALR401');
        assert.ok(nalr);
        assert.strictEqual(nalr.attendedClasses, 18);
        assert.strictEqual(nalr.totalClasses, 20);

        await new Promise((r) => setTimeout(r, 40));
        await Promise.all(runPromises);
        assert.ok(triggered.some((m) => m.type === 'deadline_24h'));
        assert.ok(triggered.some((m) => m.type === 'attendance_dropping'));
        assert.ok(triggered.some((m) => m.type === 'conflict_alert'));
      } finally {
        reminderService.runRemindersForUser = origRunner;
      }
    });

    await asyncTest('parseDocument focusFilter instructs cohort-only extraction & normalizes group', async () => {
      let seenPrompt = '';
      let seenUserText = '';
      const fakeAi = {
        models: {
          generateContent: async ({ contents, config }) => {
            seenPrompt = String(config?.systemInstruction || '');
            seenUserText = String(contents?.[0]?.parts?.[1]?.text || '');
            assert.strictEqual(config.maxOutputTokens, 16384);
            assert.strictEqual(config.temperature, 0.1);
            assert.strictEqual(config.responseMimeType, 'application/json');
            assert.ok(config.responseSchema?.properties?.exams?.items?.properties?.group);
            return {
              candidates: [{ finishReason: 'STOP' }],
              text: JSON.stringify({
                documentType: 'datesheet',
                subjects: [{ name: 'Deep Learning', code: '24CAI0306', credits: 3, targetAttendance: 75, branch: 'CSE-AIML / UCA Specialization', semester: '5 SEM' }],
                attendanceUpdates: [],
                exams: [{
                  title: 'End Term',
                  subjectCode: '24CAI0306',
                  subjectName: 'Deep Learning',
                  branch: 'CSE-AIML / UCA Specialization / iOS Specialization',
                  semester: '5 SEM',
                  group: 'group ds',
                  session: 'Session 1 (09:30 am - 11:30 am)',
                  date: '2026-12-19',
                  totalMarks: 100,
                  priority: 'High',
                }],
                tasks: [],
              }),
            };
          },
        },
      };

      const parsed = await documentParserService.parseDocument(
        {
          file: { buffer: Buffer.from('%PDF-1.4\n'), mimetype: 'application/pdf', originalname: 'datesheet.pdf' },
          focusFilter: 'CSE-AIML 5 Sem',
          now: new Date('2026-12-09T00:00:00.000Z'),
        },
        { aiClient: fakeAi }
      );

      assert.ok(seenPrompt.includes('ONLY entries matching "CSE-AIML 5 Sem"'));
      assert.ok(seenUserText.includes('extract ONLY subjects, attendanceUpdates, exams, and tasks matching "CSE-AIML 5 Sem"'));
      assert.strictEqual(parsed.exams.length, 1);
      assert.strictEqual(parsed.exams[0].group, 'Group DS');
      assert.strictEqual(parsed.exams[0].branch, 'CSE-AIML / UCA Specialization / iOS Specialization');
    });

    await asyncTest('POST /api/ai/import-extracted strictly upserts on re-scan (zero duplicates)', async () => {
      const app = express();
      app.use(express.json());
      app.use('/api/ai', aiRoutes);
      app.use(errorHandler);

      const isolatedServer = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const isolatedPort = isolatedServer.address().port;
      const isolatedUrl = `http://127.0.0.1:${isolatedPort}`;

      const rescanUser = await User.create({
        name: 'Rescan Test Student',
        email: `test_rescan_${Date.now()}@chitkara.edu.in`,
        password: 'TestPassword123!',
        university: 'Chitkara University',
        course: 'B.E. CSE-AIML',
      });
      const authHeader = {
        Authorization: `Bearer ${jwt.sign({ id: rescanUser._id }, process.env.JWT_SECRET)}`,
      };

      try {
        const firstRes = await httpJson(
          isolatedUrl,
          'POST',
          '/api/ai/import-extracted',
          {
            subjects: [{ name: 'Programming Abstractions', code: 'CS509', credits: 4, targetAttendance: 75 }],
            exams: [{
              title: 'End Term Examination - Programming Abstractions',
              subjectCode: 'CS509',
              subjectName: 'Programming Abstractions',
              date: '2026-12-20',
              session: 'Session 1 (09:30 am - 11:30 am)',
              group: 'Group DS',
              totalMarks: 100,
              priority: 'High',
            }],
            tasks: [{
              title: 'Lab Sheet 4',
              subjectCode: 'CS509',
              subjectName: 'Programming Abstractions',
              dueDate: '2026-12-18',
              type: 'Lab',
              priority: 'High',
              estimatedHours: 2,
            }],
          },
          authHeader
        );

        assert.strictEqual(firstRes.status, 201);
        assert.strictEqual(firstRes.data.data.summary.subjectsCreated, 1);
        assert.strictEqual(firstRes.data.data.summary.examsCreated, 1);
        assert.strictEqual(firstRes.data.data.summary.tasksCreated, 1);

        const secondRes = await httpJson(
          isolatedUrl,
          'POST',
          '/api/ai/import-extracted',
          {
            subjects: [{ name: 'Programming Abstractions', code: 'cs509', credits: 4, targetAttendance: 75 }],
            exams: [{
              title: 'End Term',
              subjectCode: 'cs509',
              subjectName: 'Programming Abstractions',
              date: '2026-12-20',
              session: '9:30am-11:30am',
              group: 'Group HS',
              totalMarks: 100,
              priority: 'High',
            }],
            tasks: [{
              title: '  lab sheet 4  ',
              subjectCode: 'cs509',
              subjectName: 'Programming Abstractions',
              dueDate: '2026-12-18',
              type: 'Lab',
              priority: 'Medium',
              estimatedHours: 3,
            }],
          },
          authHeader
        );

        assert.strictEqual(secondRes.status, 201);
        assert.strictEqual(secondRes.data.data.summary.subjectsCreated, 0);
        assert.strictEqual(secondRes.data.data.summary.subjectsUpdated, 0);
        assert.strictEqual(secondRes.data.data.summary.examsCreated, 0);
        assert.strictEqual(secondRes.data.data.summary.examsUpdated, 1);
        assert.strictEqual(secondRes.data.data.summary.tasksCreated, 0);
        assert.strictEqual(secondRes.data.data.summary.tasksUpdated, 1);

        const [subjCount, exams, tasks] = await Promise.all([
          Subject.countDocuments({ user: rescanUser._id }),
          Exam.find({ user: rescanUser._id }),
          Task.find({ user: rescanUser._id }),
        ]);
        assert.strictEqual(subjCount, 1);
        assert.strictEqual(exams.length, 1);
        assert.strictEqual(exams[0].name, 'End Term');
        assert.strictEqual(exams[0].group, 'Group HS');
        assert.strictEqual(tasks.length, 1);
        assert.strictEqual(tasks[0].estimatedHours, 3);
      } finally {
        await new Promise((r) => setTimeout(r, 40));
        await Promise.all([
          ReminderLog.deleteMany({ userId: rescanUser._id }),
          Task.deleteMany({ user: rescanUser._id }),
          Exam.deleteMany({ user: rescanUser._id }),
          Subject.deleteMany({ user: rescanUser._id }),
          User.deleteOne({ _id: rescanUser._id }),
        ]);
        await new Promise((resolve) => isolatedServer.close(resolve));
      }
    });
  } finally {
    await ReminderLog.deleteMany({ userId: { $in: createdIds.users } }).catch(() => {});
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
  console.error('Fatal error in AI Autopilot suite:', err);
  process.exit(1);
});
