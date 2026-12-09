/**
 * AI Chatbot Test Suite — CampusFlow AI
 *
 * Tests input validation, missing-key graceful fallback, grounded system prompt,
 * scoped tool declarations, mocked Gemini function calling, destructive action
 * confirmation enforcement, rate limiting, and HTTP route integration.
 */

'use strict';

const assert = require('assert');
const http = require('http');
const express = require('express');
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config();

const User = require('./models/User');
const Task = require('./models/Task');
const chatRoutes = require('./routes/chatRoutes');
const { errorHandler } = require('./middleware/errorMiddleware');
const {
  MAX_MESSAGE_LENGTH,
  MAX_MESSAGES_IN_REQUEST,
  getChatStatus,
  validateChatMessages,
  buildSystemPrompt,
  getToolDeclarations,
  executeConfirmedAction,
  generateChatReply,
} = require('./services/chatService');

let passed = 0;
let failed = 0;

function test(name, fn) {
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

function httpRequest(baseUrl, method, path, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      `${baseUrl}${path}`,
      {
        method,
        headers: {
          ...(payload && {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          }),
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
  console.log('🧪 RUNNING AI CHATBOT TEST SUITE');
  console.log('=================================================\n');

  console.log('1. Input Validation & Configuration Status:');

  test('validateChatMessages rejects empty arrays, invalid roles, and empty latest text', () => {
    assert.throws(() => validateChatMessages([]), /at least one message/);
    assert.throws(() => validateChatMessages([{ role: 'system', content: 'hi' }]), /Invalid message role/);
    assert.throws(() => validateChatMessages([{ role: 'user', content: '   ' }]), /cannot be empty/);
    assert.throws(
      () => validateChatMessages([{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }]),
      /latest message must come from the user/
    );
  });

  test('validateChatMessages enforces max length and message count bounds', () => {
    const tooLong = 'a'.repeat(MAX_MESSAGE_LENGTH + 1);
    assert.throws(() => validateChatMessages([{ role: 'user', content: tooLong }]), /maximum length/);

    const tooMany = Array.from({ length: MAX_MESSAGES_IN_REQUEST + 1 }, () => ({ role: 'user', content: 'hi' }));
    assert.throws(() => validateChatMessages(tooMany), /cannot exceed/);
  });

  test('validateChatMessages normalizes assistant role to model and strips leading model messages', () => {
    const normalized = validateChatMessages([
      { role: 'assistant', content: 'Welcome!' },
      { role: 'user', content: 'Check my priority formula' },
    ]);
    assert.strictEqual(normalized.length, 1);
    assert.strictEqual(normalized[0].role, 'user');
  });

  test('getChatStatus never leaks secrets and accepts keys regardless of prefix', () => {
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'AQ.testNonAIzaFormatKey12345';
    try {
      const status = getChatStatus();
      assert.strictEqual(status.configured, true);
      assert.strictEqual(typeof status.model, 'string');
      assert.strictEqual('apiKey' in status, false);
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  await asyncTest('Gemini 404 model error is surfaced clearly and never masked as AI_NOT_CONFIGURED', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'AQ.testNonAIzaFormatKey12345';
    const origError = console.error;
    console.error = () => {};
    try {
      const failingAi = {
        models: {
          generateContent: async () => {
            const err = new Error('models/old-model not found');
            err.status = 404;
            throw err;
          },
        },
      };
      let caught = null;
      try {
        await generateChatReply({ messages: [{ role: 'user', content: 'Hello' }], user: null }, { aiClient: failingAi });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught);
      assert.strictEqual(caught.statusCode, 502);
      assert.strictEqual(caught.code, 'AI_MODEL_NOT_FOUND');
      assert.notStrictEqual(caught.code, 'AI_NOT_CONFIGURED');
    } finally {
      console.error = origError;
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  await asyncTest('Missing or placeholder GEMINI_API_KEY returns friendly 503 error without crashing', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'your_gemini_api_key_here';
    try {
      let caught = null;
      try {
        await generateChatReply({ messages: [{ role: 'user', content: 'Hello' }], user: null });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught);
      assert.strictEqual(caught.statusCode, 503);
      assert.strictEqual(caught.code, 'AI_NOT_CONFIGURED');
      assert.ok(caught.message.includes('GEMINI_API_KEY'));
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  console.log('\n2. System Prompt Grounding & Auth-Scoped Tools:');

  test('buildSystemPrompt grounds CampusFlow AI formulas and distinguishes guest vs student', () => {
    const guestPrompt = buildSystemPrompt({ user: null, currentPage: 'landing' });
    assert.ok(guestPrompt.includes('Priority Engine'));
    assert.ok(guestPrompt.includes('Urgency (40%)'));
    assert.ok(guestPrompt.includes('NOT signed in'));

    const studentPrompt = buildSystemPrompt({
      user: { name: 'Test Student', university: 'Chitkara University', course: 'B.Tech CSE', semester: 5 },
      currentPage: 'dashboard',
    });
    assert.ok(studentPrompt.includes('Test Student'));
    assert.ok(studentPrompt.includes('Semester 5'));
  });

  test('getToolDeclarations restricts student tools when unauthenticated', () => {
    const guestTools = getToolDeclarations(false).map((t) => t.name);
    assert.ok(guestTools.includes('navigate_to_page'));
    assert.ok(guestTools.includes('calculate_attendance_projection'));
    assert.strictEqual(guestTools.includes('get_academic_overview'), false);
    assert.strictEqual(guestTools.includes('delete_task'), false);

    const studentTools = getToolDeclarations(true).map((t) => t.name);
    assert.ok(studentTools.includes('get_academic_overview'));
    assert.ok(studentTools.includes('create_task'));
    assert.ok(studentTools.includes('delete_task'));
  });

  await asyncTest('Mocked Gemini tool call executes attendance math and navigation cleanly', async () => {
    let callCount = 0;
    const mockAi = {
      models: {
        generateContent: async () => {
          callCount += 1;
          if (callCount === 1) {
            return {
              functionCalls: [
                { id: 'c1', name: 'calculate_attendance_projection', args: { attended: 18, conducted: 25, threshold: 75 } },
                { id: 'c2', name: 'navigate_to_page', args: { page: 'login', reason: 'Sign in to view live records' } },
              ],
              candidates: [{ content: { role: 'model', parts: [{ text: '' }] } }],
            };
          }
          return {
            text: 'Your attendance is **72%** — you need **3** consecutive classes to reach 75%.',
            functionCalls: [],
          };
        },
      },
    };

    const result = await generateChatReply(
      { messages: [{ role: 'user', content: 'If I attended 18 of 25 classes, how many do I need?' }], user: null },
      { aiClient: mockAi }
    );

    assert.strictEqual(callCount, 2);
    assert.ok(result.reply.includes('72%'));
    assert.strictEqual(result.suggestedPages.length, 1);
    assert.strictEqual(result.suggestedPages[0].page, 'login');
  });

  console.log('\n3. Destructive Confirmation Gate & Database Isolation:');

  let testUser = null;
  let testTask = null;

  try {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGODB_LOCAL_URI || 'mongodb://127.0.0.1:27017/campusflow');
    }

    testUser = await User.create({
      name: 'Chat Test Student',
      email: `chattest_${Date.now()}@chitkara.edu.in`,
      password: 'TestPassword123!',
      university: 'Chitkara University',
      course: 'B.Tech CSE',
      semester: 4,
      emailVerified: true,
    });

    testTask = await Task.create({
      user: testUser._id,
      title: 'Temporary Chat Deletion Target',
      type: 'Assignment',
      deadline: new Date(Date.now() + 48 * 60 * 60 * 1000),
      estimatedHours: 2,
    });

    await asyncTest('Calling delete_task tool never deletes immediately and emits pendingConfirmation', async () => {
      let step = 0;
      const mockAi = {
        models: {
          generateContent: async () => {
            step += 1;
            if (step === 1) {
              return {
                functionCalls: [{ id: 'del1', name: 'delete_task', args: { title: 'Temporary Chat Deletion Target' } }],
                candidates: [{ content: { role: 'model', parts: [{ text: '' }] } }],
              };
            }
            return {
              text: 'Please confirm if you want me to permanently delete "Temporary Chat Deletion Target".',
              functionCalls: [],
            };
          },
        },
      };

      const res = await generateChatReply(
        { messages: [{ role: 'user', content: 'Delete Temporary Chat Deletion Target' }], user: testUser },
        { aiClient: mockAi }
      );

      assert.ok(res.pendingConfirmation);
      assert.strictEqual(res.pendingConfirmation.type, 'delete_task');
      assert.strictEqual(res.pendingConfirmation.targetId, String(testTask._id));

      // Verify task still exists in MongoDB!
      const stillExists = await Task.findById(testTask._id);
      assert.ok(stillExists, 'Task must NOT be deleted before explicit confirmation');
    });

    await asyncTest('executeConfirmedAction deletes task only after explicit confirmation by owner', async () => {
      const otherUserId = new mongoose.Types.ObjectId();
      await assert.rejects(
        () =>
          executeConfirmedAction({
            user: { _id: otherUserId },
            confirmedAction: { type: 'delete_task', targetId: String(testTask._id) },
          }),
        /not found/
      );

      const confirmed = await executeConfirmedAction({
        user: testUser,
        confirmedAction: { type: 'delete_task', targetId: String(testTask._id) },
      });
      assert.ok(confirmed.reply.includes('Deleted task'));

      const deletedDoc = await Task.findById(testTask._id);
      assert.strictEqual(deletedDoc, null);
      testTask = null;
    });
  } finally {
    if (testTask) await Task.findByIdAndDelete(testTask._id).catch(() => {});
    if (testUser) await User.findByIdAndDelete(testUser._id).catch(() => {});
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }

  console.log('\n4. HTTP Route Integration & Rate Limiter:');

  const app = express();
  app.use(express.json());
  app.use('/api/chat', chatRoutes);
  app.use(errorHandler);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    await asyncTest('GET /api/chat/status returns 200 with model info', async () => {
      const res = await httpRequest(baseUrl, 'GET', '/api/chat/status');
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(typeof res.data.data.configured, 'boolean');
    });

    await asyncTest('POST /api/chat rejects empty payload with 400 and enforces rate limit after 20 requests', async () => {
      const bad = await httpRequest(baseUrl, 'POST', '/api/chat', { message: '   ' });
      assert.strictEqual(bad.status, 400);

      // Fire remaining requests up to 20 limit (bad request counts as #1)
      let hit429 = false;
      for (let i = 0; i < 21; i++) {
        const r = await httpRequest(baseUrl, 'POST', '/api/chat', { message: '' });
        if (r.status === 429) {
          hit429 = true;
          break;
        }
      }
      assert.strictEqual(hit429, true, 'Expected rate limiter to return HTTP 429 after 20 requests/min');
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log('\n-------------------------------------------------');
  console.log(`TOTAL PASSED: ${passed}`);
  console.log(`TOTAL FAILED: ${failed}`);
  console.log('-------------------------------------------------\n');

  process.exit(failed > 0 ? 1 : 0);
}

runSuite().catch((err) => {
  console.error('Fatal error in chat test suite:', err);
  process.exit(1);
});
