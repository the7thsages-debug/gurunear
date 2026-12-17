import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { test } from 'node:test';
import { sign } from '../src/middleware/auth.js';
import auth from '../src/routes/auth.js';
import planner from '../src/routes/planner.js';
import teachers from '../src/routes/teachers.js';
import User from '../src/models/User.js';

async function startRouter(t, prefix, router) {
  const app = express();
  app.use(express.json());
  app.use(prefix, router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function postJson(url, body, token) {
  return fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(body)
  });
}

test('auth registration rejects malformed credentials and roles before database access', async (t) => {
  const baseUrl = await startRouter(t, '/api/auth', auth);

  const invalidEmail = await postJson(`${baseUrl}/api/auth/register`, {
    email: 'not-an-email',
    password: 'long-enough-password',
    role: 'student'
  });
  assert.equal(invalidEmail.status, 400);
  assert.match((await invalidEmail.json()).message, /valid email/i);

  const shortPassword = await postJson(`${baseUrl}/api/auth/register`, {
    email: 'student@example.com',
    password: 'short',
    role: 'student'
  });
  assert.equal(shortPassword.status, 400);
  assert.match((await shortPassword.json()).message, /at least 8 characters/i);

  const invalidRole = await postJson(`${baseUrl}/api/auth/register`, {
    email: 'student@example.com',
    password: 'long-enough-password',
    role: 'admin'
  });
  assert.equal(invalidRole.status, 400);
  assert.match((await invalidRole.json()).message, /student or teacher/i);
});

test('planner generate rejects an invalid profile', async (t) => {
  process.env.JWT_SECRET = 'test-only-jwt-secret-long-enough-for-unit-tests';
  const userId = '507f1f77bcf86cd799439011';
  t.mock.method(User, 'findById', async () => ({ _id: userId, role: 'student' }));
  const token = sign({ _id: userId });
  const baseUrl = await startRouter(t, '/api/planner', planner);

  const response = await postJson(`${baseUrl}/api/planner/generate`, { profile: {} }, token);

  assert.equal(response.status, 400);
  assert.match((await response.json()).message, /study preferences/i);
  delete process.env.JWT_SECRET;
});

test('teacher search treats regex metacharacters in a query literally', async (t) => {
  process.env.JWT_SECRET = 'test-only-jwt-secret-long-enough-for-unit-tests';
  const userId = '507f1f77bcf86cd799439011';
  t.mock.method(User, 'findById', async () => ({
    _id: userId,
    role: 'student',
    country: 'India',
    state: 'West Bengal',
    district: 'Kolkata',
    region: 'Salt Lake',
    board: 'CBSE'
  }));
  let pipeline;
  t.mock.method(User, 'aggregate', async (value) => {
    pipeline = value;
    return [{ data: [], total: [] }];
  });
  const token = sign({ _id: userId });
  const baseUrl = await startRouter(t, '/api/teachers', teachers);

  const response = await fetch(`${baseUrl}/api/teachers?subject=${encodeURIComponent('[x](.*)')}`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
  const subjectFilter = pipeline[0].$match.subject;
  assert.equal(subjectFilter.test('[x](.*)'), true);
  assert.equal(subjectFilter.test('x'), false);
  delete process.env.JWT_SECRET;
});
