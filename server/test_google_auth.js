/**
 * Google OAuth Authentication Test Suite — CampusFlow AI
 *
 * Verifies:
 *  - User model passwordless creation & safe matchPassword for Google users
 *  - POST /api/auth/google missing config (503) & missing token (400) handling
 *  - Domain allowlist enforcement (403 on disallowed domain)
 *  - Auto-provisioning new student account and linking existing account via ID token
 */

'use strict';

const assert = require('assert');
const http = require('http');
const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const { OAuth2Client } = require('google-auth-library');

dotenv.config({ path: path.resolve(__dirname, '.env') });

const User = require('./models/User');
const authRoutes = require('./routes/authRoutes');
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
  console.log('🧪 RUNNING GOOGLE OAUTH AUTH TEST SUITE');
  console.log('=================================================\n');

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use(errorHandler);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const createdUserIds = [];
  const origVerifyIdToken = OAuth2Client.prototype.verifyIdToken;
  const origGoogleClientId = process.env.GOOGLE_CLIENT_ID;
  const origAllowedDomains = process.env.ALLOWED_EMAIL_DOMAINS;

  try {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGODB_LOCAL_URI || 'mongodb://127.0.0.1:27017/campusflow');
    }

    await asyncTest('User model allows passwordless Google users and returns false on matchPassword', async () => {
      const email = `googlemodel_${Date.now()}@chitkara.edu.in`;
      const gUser = await User.create({
        name: 'Google Model Student',
        email,
        authProvider: 'google',
        googleId: `gid_${Date.now()}`,
        avatar: 'https://example.com/avatar.png',
        university: 'Chitkara University',
        course: 'B.Tech CSE',
        semester: 4,
        emailVerified: true,
      });
      createdUserIds.push(gUser._id);
      assert.strictEqual(gUser.authProvider, 'google');
      assert.strictEqual(await gUser.matchPassword('anything'), false);
    });

    await asyncTest('POST /api/auth/google returns 503 when GOOGLE_CLIENT_ID is empty', async () => {
      process.env.GOOGLE_CLIENT_ID = '';
      const res = await httpRequest(baseUrl, 'POST', '/api/auth/google', { credential: 'fake' });
      assert.strictEqual(res.status, 503);
      assert.strictEqual(res.data.code, 'GOOGLE_NOT_CONFIGURED');
    });

    await asyncTest('POST /api/auth/google returns 400 when credential is missing', async () => {
      process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
      const res = await httpRequest(baseUrl, 'POST', '/api/auth/google', {});
      assert.strictEqual(res.status, 400);
    });

    await asyncTest('POST /api/auth/google enforces ALLOWED_EMAIL_DOMAINS with 403', async () => {
      process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
      process.env.ALLOWED_EMAIL_DOMAINS = 'chitkara.edu.in,chitkara.ac.in';
      OAuth2Client.prototype.verifyIdToken = async () => ({
        getPayload: () => ({
          sub: `gid_disallowed_${Date.now()}`,
          email: 'outsider@gmail.com',
          email_verified: true,
          name: 'Outside User',
          picture: 'https://example.com/p.png',
        }),
      });

      const res = await httpRequest(baseUrl, 'POST', '/api/auth/google', { credential: 'mock-id-token' });
      assert.strictEqual(res.status, 403);
      assert.strictEqual(res.data.success, false);
    });

    const testGoogleEmail = `googleuser_${Date.now()}@chitkara.edu.in`;
    const testGoogleSub = `gid_live_${Date.now()}`;

    await asyncTest('POST /api/auth/google creates verified student and returns JWT + user payload', async () => {
      process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
      process.env.ALLOWED_EMAIL_DOMAINS = 'chitkara.edu.in,chitkara.ac.in,campusflow.ai';

      OAuth2Client.prototype.verifyIdToken = async ({ idToken, audience }) => {
        assert.strictEqual(idToken, 'valid-mock-id-token');
        assert.strictEqual(audience, 'test-google-client-id');
        return {
          getPayload: () => ({
            sub: testGoogleSub,
            email: testGoogleEmail,
            email_verified: true,
            name: 'Aarav Google',
            picture: 'https://example.com/aarav.png',
          }),
        };
      };

      const res = await httpRequest(baseUrl, 'POST', '/api/auth/google', { credential: 'valid-mock-id-token' });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.success, true);
      assert.ok(res.data.data.token);
      assert.strictEqual(res.data.data.user.email, testGoogleEmail);
      assert.strictEqual(res.data.data.user.isNewRegistration, true);
      assert.strictEqual(res.data.data.user.authProvider, 'google');
      createdUserIds.push(res.data.data.user._id);

      // Verify returned JWT works against GET /api/auth/me
      const me = await httpRequest(baseUrl, 'GET', '/api/auth/me', null, {
        Authorization: `Bearer ${res.data.data.token}`,
      });
      assert.strictEqual(me.status, 200);
      assert.strictEqual(me.data.data.user.email, testGoogleEmail);
    });

    await asyncTest('POST /api/auth/google signs in existing user on subsequent login with isNewRegistration: false', async () => {
      const res = await httpRequest(baseUrl, 'POST', '/api/auth/google', { credential: 'valid-mock-id-token' });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.success, true);
      assert.strictEqual(res.data.data.user.email, testGoogleEmail);
      assert.strictEqual(res.data.data.user.isNewRegistration, false);
    });
  } finally {
    OAuth2Client.prototype.verifyIdToken = origVerifyIdToken;
    if (origGoogleClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = origGoogleClientId;
    if (origAllowedDomains === undefined) delete process.env.ALLOWED_EMAIL_DOMAINS;
    else process.env.ALLOWED_EMAIL_DOMAINS = origAllowedDomains;

    for (const id of createdUserIds) {
      await User.findByIdAndDelete(id).catch(() => {});
    }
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
  console.error('Fatal error in Google auth test suite:', err);
  process.exit(1);
});
