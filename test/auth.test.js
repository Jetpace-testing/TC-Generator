import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

let auth;
let dir;

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-auth-'));
  process.env.TC_DATA_DIR = dir;
  auth = await import('../lib/auth.js');
});

after(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

test('users: create, verify, wrong password, duplicate, weak password', async () => {
  assert.equal(await auth.hasUsers(), false);
  const u = await auth.createUser({ name: 'purvik', password: 'correct horse', admin: true });
  assert.deepEqual({ name: u.name, admin: u.admin }, { name: 'purvik', admin: true });
  assert.equal(await auth.hasUsers(), true);
  assert.equal((await auth.verifyUser('purvik', 'correct horse'))?.name, 'purvik');
  assert.equal(await auth.verifyUser('purvik', 'wrong'), null);
  assert.equal(await auth.verifyUser('nobody', 'correct horse'), null);
  await assert.rejects(auth.createUser({ name: 'Purvik', password: 'another one' }), /already exists/);
  await assert.rejects(auth.createUser({ name: 'jugal', password: 'short' }), /at least 8/);
  await assert.rejects(auth.createUser({ name: 'bad name!', password: 'long enough' }), /User name/);
  // Passwords are never stored in clear, and every change is logged with who made it.
  const raw = await fs.readFile(path.join(dir, 'users.json'), 'utf8');
  assert.doesNotMatch(raw, /correct horse/);
  const log = await fs.readFile(path.join(dir, 'user-changes.log'), 'utf8');
  assert.match(log, /created administrator "purvik"  \(by unknown\)/);
  assert.doesNotMatch(log, /correct horse/);
});

test('changes log records the actor for password changes and deletions', async () => {
  await auth.createUser({ name: 'temp', password: 'temporary-1' }, 'purvik');
  await auth.setPassword('temp', 'temporary-2', 'purvik');
  await auth.deleteUser('temp', 'purvik');
  const log = await fs.readFile(path.join(dir, 'user-changes.log'), 'utf8');
  assert.match(log, /created user "temp"  \(by purvik\)/);
  assert.match(log, /changed password of "temp"  \(by purvik\)/);
  assert.match(log, /deleted user "temp"  \(by purvik\)/);
  assert.doesNotMatch(log, /temporary-/);
});

test('cookie is marked Secure for HTTPS', () => {
  assert.match(auth.cookieHeader('abc', true), /; Secure; Max-Age/);
  assert.doesNotMatch(auth.cookieHeader('abc', false), /Secure/);
});

test('users: password change signs out old sessions; last admin cannot be deleted', async () => {
  const user = await auth.verifyUser('purvik', 'correct horse');
  const token = auth.createSession(user);
  const req = (cookie) => ({ headers: { cookie }, socket: {} });
  const r = req(`tc_session=${token}`);
  auth.attachUser(r, {}, () => {});
  assert.equal(r.user.name, 'purvik');

  await auth.setPassword('purvik', 'new password 1');
  const r2 = req(`tc_session=${token}`);
  auth.attachUser(r2, {}, () => {});
  assert.equal(r2.user, null);
  assert.equal((await auth.verifyUser('purvik', 'new password 1'))?.name, 'purvik');

  await assert.rejects(auth.deleteUser('purvik'), /last administrator/);
  await auth.createUser({ name: 'jugal', password: 'jugal pass 1' });
  await auth.deleteUser('jugal');
  assert.deepEqual((await auth.listUsers()).map((u) => u.name), ['purvik']);
});

test('login throttling blocks after five failures', () => {
  const ip = '10.0.0.5';
  for (let i = 0; i < 4; i++) auth.loginFailed(ip);
  assert.equal(auth.loginBlocked(ip), false);
  auth.loginFailed(ip);
  assert.equal(auth.loginBlocked(ip), true);
  auth.loginSucceeded(ip);
  assert.equal(auth.loginBlocked(ip), false);
});

test('cookie header and loopback detection', () => {
  assert.match(auth.cookieHeader('abc'), /^tc_session=abc; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
  assert.match(auth.cookieHeader(null), /Max-Age=0/);
  assert.equal(auth.isLoopback({ socket: { remoteAddress: '::ffff:127.0.0.1' } }), true);
  assert.equal(auth.isLoopback({ socket: { remoteAddress: '192.168.1.20' } }), false);
});
