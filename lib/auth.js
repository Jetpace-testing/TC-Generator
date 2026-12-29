// User accounts and sign-in sessions.
// Users live in data/users.json with scrypt-hashed passwords. Sessions are kept in
// memory, so restarting the server signs everyone out.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './paths.js';

const USERS_FILE = path.join(DATA_DIR, 'users.json');
const CHANGES_LOG = path.join(DATA_DIR, 'user-changes.log');
export const COOKIE = 'tc_session';
const SESSION_HOURS = 12;
const MIN_PASSWORD = 8;
const NAME = /^[A-Za-z0-9._-]{2,32}$/;

// ---------------------------------------------------------------------------
// Users

async function readUsers() {
  try {
    return JSON.parse(await fs.readFile(USERS_FILE, 'utf8')).users ?? [];
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

async function writeUsers(users) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${USERS_FILE}.tmp`;
  await fs.writeFile(tmp, JSON.stringify({ users }, null, 2));
  await fs.rename(tmp, USERS_FILE);
}

// Every account change is appended here: what, who did it, when. Never the password itself.
async function logChange(what, by) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.appendFile(CHANGES_LOG, `${new Date().toISOString()}  ${what}  (by ${by ?? 'unknown'})\n`);
}

function hash(password, salt) {
  return crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
}

function checkPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    throw new Error(`Password must be at least ${MIN_PASSWORD} characters.`);
  }
}

const publicUser = (u) => ({ name: u.name, admin: Boolean(u.admin), createdAt: u.createdAt });

export async function hasUsers() {
  return (await readUsers()).length > 0;
}

export async function listUsers() {
  return (await readUsers()).map(publicUser);
}

export async function createUser({ name, password, admin = false }, by) {
  if (typeof name !== 'string' || !NAME.test(name)) {
    throw new Error('User name: 2-32 letters, digits, dots, dashes or underscores.');
  }
  checkPassword(password);
  const users = await readUsers();
  if (users.some((u) => u.name.toLowerCase() === name.toLowerCase())) throw new Error(`User "${name}" already exists.`);
  const salt = crypto.randomBytes(16).toString('hex');
  const user = { name, salt, hash: hash(password, salt), admin: Boolean(admin), createdAt: new Date().toISOString() };
  users.push(user);
  await writeUsers(users);
  await logChange(`created ${admin ? 'administrator' : 'user'} "${name}"`, by);
  return publicUser(user);
}

export async function setPassword(name, password, by) {
  checkPassword(password);
  const users = await readUsers();
  const user = users.find((u) => u.name === name);
  if (!user) throw new Error(`User "${name}" not found.`);
  user.salt = crypto.randomBytes(16).toString('hex');
  user.hash = hash(password, user.salt);
  await writeUsers(users);
  await logChange(`changed password of "${name}"`, by);
  // Other sessions of this user are signed out.
  for (const [token, s] of sessions) if (s.name === name) sessions.delete(token);
}

export async function deleteUser(name, by) {
  const users = await readUsers();
  const user = users.find((u) => u.name === name);
  if (!user) throw new Error(`User "${name}" not found.`);
  if (user.admin && users.filter((u) => u.admin).length === 1) throw new Error('Cannot delete the last administrator.');
  await writeUsers(users.filter((u) => u !== user));
  await logChange(`deleted ${user.admin ? 'administrator' : 'user'} "${name}"`, by);
  for (const [token, s] of sessions) if (s.name === name) sessions.delete(token);
}

// Returns the user on success, null otherwise. Takes the same time either way.
export async function verifyUser(name, password) {
  const users = await readUsers();
  const user = users.find((u) => u.name === String(name ?? ''));
  const salt = user?.salt ?? 'no-such-user';
  const expected = user ? Buffer.from(user.hash, 'hex') : Buffer.alloc(64);
  const actual = Buffer.from(hash(String(password ?? ''), salt), 'hex');
  const ok = crypto.timingSafeEqual(expected, actual);
  return ok && user ? publicUser(user) : null;
}

// ---------------------------------------------------------------------------
// Sessions

const sessions = new Map(); // token -> { name, admin, expires }

export function createSession(user) {
  const token = crypto.randomBytes(32).toString('base64url');
  sessions.set(token, { name: user.name, admin: user.admin, expires: Date.now() + SESSION_HOURS * 3600000 });
  return token;
}

export function destroySession(token) {
  sessions.delete(token);
}

function sessionFromRequest(req) {
  const m = /(?:^|;\s*)tc_session=([A-Za-z0-9_-]+)/.exec(req.headers.cookie ?? '');
  const s = m && sessions.get(m[1]);
  if (!s) return null;
  if (s.expires < Date.now()) {
    sessions.delete(m[1]);
    return null;
  }
  s.expires = Date.now() + SESSION_HOURS * 3600000; // sliding expiry
  return { token: m[1], ...s };
}

// With HTTPS the cookie is marked Secure so it is never sent over plain HTTP.
export function cookieHeader(token, secure = false) {
  const flags = `Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  return token
    ? `${COOKIE}=${token}; ${flags}; Max-Age=${SESSION_HOURS * 3600}`
    : `${COOKIE}=; ${flags}; Max-Age=0`;
}

export function isLoopback(req) {
  const ip = req.socket.remoteAddress ?? '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

// ---------------------------------------------------------------------------
// Sign-in throttling: after 5 wrong passwords from one address, wait a minute.

const attempts = new Map(); // ip -> { count, blockedUntil }

export function loginBlocked(ip) {
  const a = attempts.get(ip);
  return Boolean(a && a.blockedUntil > Date.now());
}

export function loginFailed(ip) {
  const a = attempts.get(ip) ?? { count: 0, blockedUntil: 0 };
  a.count++;
  if (a.count >= 5) {
    a.count = 0;
    a.blockedUntil = Date.now() + 60000;
  }
  attempts.set(ip, a);
}

export function loginSucceeded(ip) {
  attempts.delete(ip);
}

// ---------------------------------------------------------------------------
// Express middleware

export function attachUser(req, res, next) {
  req.session = sessionFromRequest(req);
  req.user = req.session ? { name: req.session.name, admin: req.session.admin } : null;
  next();
}

export function requireUser(req, res, next) {
  if (req.user) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Please sign in.' });
  res.redirect('/login');
}

export function requireAdmin(req, res, next) {
  if (req.user?.admin) return next();
  res.status(403).json({ error: 'Only an administrator can do that.' });
}
