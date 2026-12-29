// Jetpace TC Generator: web app for the office network. Run `npm start`, then open
// http://localhost:4870 (or this PC's address from another computer). Sign-in required.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { ROOT, OUTPUT_DIR } from './lib/paths.js';
import { listTemplates, loadTemplate, saveDefaults, resetDefaults } from './lib/templates.js';
import { validate, outputFileName } from './lib/certificate.js';
import { renderCertificate } from './lib/render.js';
import { htmlToPdf, closeBrowser } from './lib/pdf.js';
import { newId, saveRecord, listRecords, getRecord } from './lib/history.js';
import * as auth from './lib/auth.js';
import { libraryConfig, listPdfs, resolvePdf, savePdf, logLibraryChange, MAX_UPLOAD_BYTES } from './lib/library.js';
import { docxFor } from './lib/word.js';

const PORT = Number(process.env.PORT ?? 4870);
const HOST = process.env.HOST ?? '0.0.0.0'; // every network interface; set HOST=127.0.0.1 for this PC only
const PUBLIC = path.join(ROOT, 'public');
const CERTS = path.join(ROOT, 'certs');

// HTTPS when certificates exist (run `npm run cert` to make them); plain HTTP otherwise.
// TC_HTTPS=0 forces plain HTTP, e.g. for a trial copy on another port.
const tls = process.env.TC_HTTPS !== '0' && existsSync(path.join(CERTS, 'server.key')) && existsSync(path.join(CERTS, 'server.crt'))
  ? { key: readFileSync(path.join(CERTS, 'server.key')), cert: readFileSync(path.join(CERTS, 'server.crt')) }
  : null;
const cookie = (token) => auth.cookieHeader(token, Boolean(tls));

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '10mb' }));
app.use(auth.attachUser);

// ---------------------------------------------------------------------------
// Sign-in (no session needed)

app.get('/login', (req, res) => (req.user ? res.redirect('/') : res.sendFile(path.join(PUBLIC, 'login.html'))));
for (const f of ['style.css', 'login.js']) app.get(`/${f}`, (req, res) => res.sendFile(path.join(PUBLIC, f)));

app.get('/api/auth/status', async (req, res) => {
  const users = await auth.hasUsers();
  res.json({ user: req.user, setupNeeded: !users, setupAllowed: !users && auth.isLoopback(req) });
});

// Creates the first administrator. Only possible from this PC, and only while
// there are no users at all, so nobody on the network can claim the app first.
app.post('/api/auth/setup', async (req, res) => {
  if (await auth.hasUsers()) return res.status(403).json({ error: 'Already set up. Please sign in.' });
  if (!auth.isLoopback(req)) return res.status(403).json({ error: 'The first user must be created on the server PC itself.' });
  const user = await auth.createUser({ name: req.body.name, password: req.body.password, admin: true }, 'first-run setup');
  res.setHeader('Set-Cookie', cookie(auth.createSession(user)));
  res.json({ user });
});

app.post('/api/auth/login', async (req, res) => {
  const ip = req.socket.remoteAddress;
  if (auth.loginBlocked(ip)) return res.status(429).json({ error: 'Too many wrong attempts. Wait a minute and try again.' });
  const user = await auth.verifyUser(req.body.name, req.body.password);
  if (!user) {
    auth.loginFailed(ip);
    await new Promise((r) => setTimeout(r, 400));
    return res.status(401).json({ error: 'Wrong user name or password.' });
  }
  auth.loginSucceeded(ip);
  res.setHeader('Set-Cookie', cookie(auth.createSession(user)));
  res.json({ user });
});

app.post('/api/auth/logout', (req, res) => {
  if (req.session) auth.destroySession(req.session.token);
  res.setHeader('Set-Cookie', cookie(null));
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Everything below needs a signed-in user.

app.use(auth.requireUser);
// Browsers must always check for a newer copy of the app files, so an update takes effect on reload.
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-cache');
  next();
});
app.get('/', (req, res) => res.sendFile(path.join(PUBLIC, 'index.html')));
app.get('/library', (req, res) => res.sendFile(path.join(PUBLIC, 'library.html')));
app.use(express.static(PUBLIC, { index: false }));
// Only the helpers the browser shares with the server.
for (const f of ['expr.js', 'format.js', 'certificate.js']) app.get(`/lib/${f}`, (req, res) => res.sendFile(path.join(ROOT, 'lib', f)));
app.use('/output', express.static(OUTPUT_DIR));

app.post('/api/auth/password', async (req, res) => {
  if (!(await auth.verifyUser(req.user.name, req.body.current))) return res.status(400).json({ error: 'Current password is wrong.' });
  await auth.setPassword(req.user.name, req.body.password, req.user.name);
  res.setHeader('Set-Cookie', cookie(auth.createSession(req.user)));
  res.json({ ok: true });
});

app.get('/api/users', auth.requireAdmin, async (req, res) => res.json(await auth.listUsers()));
app.post('/api/users', auth.requireAdmin, async (req, res) => {
  res.json(await auth.createUser({ name: req.body.name, password: req.body.password, admin: Boolean(req.body.admin) }, req.user.name));
});
app.post('/api/users/:name/password', auth.requireAdmin, async (req, res) => {
  await auth.setPassword(req.params.name, req.body.password, req.user.name);
  res.json({ ok: true });
});
app.delete('/api/users/:name', auth.requireAdmin, async (req, res) => {
  if (req.params.name === req.user.name) return res.status(400).json({ error: 'You cannot delete your own account.' });
  await auth.deleteUser(req.params.name, req.user.name);
  res.json({ ok: true });
});

// Addresses other PCs can use, shown in the app.
app.get('/api/info', (req, res) => {
  const addresses = Object.values(os.networkInterfaces()).flat()
    .filter((i) => i.family === 'IPv4' && !i.internal)
    .map((i) => `${scheme}://${i.address}:${PORT}`);
  res.json({ addresses, hostname: os.hostname(), port: PORT, network: HOST !== '127.0.0.1', https: Boolean(tls) });
});

// ---------------------------------------------------------------------------
// Library: PDFs in the folder named in library.json

app.get('/api/library', async (req, res) => {
  const { folder, title } = await libraryConfig();
  if (!folder) return res.json({ title, files: [], note: 'No library folder is set. Put its path in library.json.' });
  res.json({ title, files: await listPdfs(folder) });
});

// ?path=<file> shows the PDF in the browser; add &download=1 to save it instead.
app.get('/api/library/file', async (req, res) => {
  const { folder } = await libraryConfig();
  if (!folder) return res.status(404).json({ error: 'No library folder is set.' });
  let file;
  try {
    file = resolvePdf(folder, req.query.path);
    await fs.access(file);
  } catch {
    return res.status(404).json({ error: 'No such document.' });
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition',
    `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`);
  res.sendFile(file);
});

// Upload: the request body is the PDF itself, ?name=<file name>. An existing document
// is replaced only for an administrator who confirmed it (&replace=1).
app.put('/api/library/file', express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }), async (req, res) => {
  const { folder, uploadFolder } = await libraryConfig();
  if (!folder) return res.status(404).json({ error: 'No library folder is set.' });
  try {
    const saved = await savePdf(folder, uploadFolder, req.query.name, req.body, {
      replace: req.query.replace === '1' && req.user.admin,
    });
    await logLibraryChange(`${saved.replaced ? 'replaced' : 'uploaded'} "${saved.path}" (${saved.size} bytes)`, req.user.name);
    res.json(saved);
  } catch (e) {
    if (e.code === 'EXISTS') return res.status(409).json({ error: e.message, exists: true, canReplace: req.user.admin });
    res.status(400).json({ error: e.message });
  }
});

// ---------------------------------------------------------------------------
// Certificates

function cleanInput(body) {
  return {
    fields: body.fields ?? {},
    serials: (body.serials ?? []).map((s) => String(s).trim()).filter(Boolean),
    points: body.points ?? {},
    readings: body.readings ?? [],
    options: {
      letterhead: Boolean(body.options?.letterhead),
      signature: Boolean(body.options?.signature),
      // Optional "Details of the UUC output" box on Jetpace certificates.
      uuc: Boolean(body.options?.uuc),
      uucOutput: String(body.options?.uucOutput ?? '').trim(),
    },
  };
}

async function uniquePdfPath(base) {
  for (let i = 0; ; i++) {
    const name = i === 0 ? `${base}.pdf` : `${base} (${i + 1}).pdf`;
    try {
      await fs.access(path.join(OUTPUT_DIR, name));
    } catch {
      return name;
    }
  }
}

app.get('/api/templates', async (req, res) => {
  res.json(await listTemplates());
});

app.get('/api/templates/:id', async (req, res) => {
  res.json(await loadTemplate(req.params.id));
});

app.put('/api/templates/:id/defaults', async (req, res) => {
  const t = await loadTemplate(req.params.id);
  await saveDefaults(t, req.body);
  res.json({ ok: true });
});

app.delete('/api/templates/:id/defaults', async (req, res) => {
  await resetDefaults(req.params.id);
  res.json({ ok: true });
});

app.post('/api/preview', async (req, res) => {
  const t = await loadTemplate(req.body.templateId);
  const input = cleanInput(req.body);
  if (input.serials.length === 0) input.serials = ['(serial no.)'];
  const { html, doc } = await renderCertificate(t, input);
  res.json({ html, warnings: doc.warnings, errors: validate(t, cleanInput(req.body)) });
});

app.post('/api/generate', async (req, res) => {
  const t = await loadTemplate(req.body.templateId);
  const input = cleanInput(req.body);
  const errors = validate(t, input);
  if (errors.length) return res.status(400).json({ error: errors.join('\n') });

  const { html, doc } = await renderCertificate(t, input);
  const pdf = await htmlToPdf(html);
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  const file = await uniquePdfPath(outputFileName(t, input, doc));
  await fs.writeFile(path.join(OUTPUT_DIR, file), pdf);

  const id = newId();
  await saveRecord({
    id,
    createdAt: new Date().toISOString(),
    issuedBy: req.user.name,
    templateId: t.id,
    templateName: t.name,
    customer: input.fields.customer ?? '',
    serialRange: doc.pages[0].scope.serialRange,
    file,
    warnings: doc.warnings.map((w) => w.message),
    input,
  });
  res.json({ id, file, url: `/output/${encodeURIComponent(file)}`, warnings: doc.warnings });
});

app.get('/api/history', async (req, res) => {
  res.json(await listRecords());
});

app.get('/api/history/:id', async (req, res) => {
  res.json(await getRecord(req.params.id));
});

// Word copy of an issued certificate, made from its PDF on first request.
app.get('/api/history/:id/docx', async (req, res) => {
  const rec = await getRecord(req.params.id);
  const pdf = path.join(OUTPUT_DIR, rec.file);
  try {
    await fs.access(pdf);
  } catch {
    return res.status(404).json({ error: 'The PDF of this certificate is no longer in the output folder.' });
  }
  const docx = await docxFor(pdf);
  res.download(docx, rec.file.replace(/\.pdf$/i, '.docx'));
});

app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The file is larger than 100 MB.' });
  console.error(err);
  res.status(400).json({ error: err.message });
});

// ---------------------------------------------------------------------------

const scheme = tls ? 'https' : 'http';
const url = `${scheme}://localhost:${PORT}`;

let opened = false;
function openBrowser() {
  if (opened || !process.argv.includes('--open') || process.platform !== 'win32') return;
  opened = true;
  spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
}

const server = tls ? https.createServer(tls, app) : http.createServer(app);
server.listen(PORT, HOST);

// Optional: HTTP_PORT=80 adds a plain-HTTP listener that sends http://<address> (no port
// needed) to the https address. Off by default; on this PC port 80 is taken by Windows.
const HTTP_PORT = tls ? Number(process.env.HTTP_PORT ?? 0) : 0;
if (HTTP_PORT) {
  const redirect = http.createServer((req, res) => {
    const host = (req.headers.host ?? `localhost`).replace(/:\d+$/, '');
    res.writeHead(301, { Location: `https://${host}:${PORT}${req.url}` });
    res.end();
  });
  redirect.on('error', (err) => console.log(`Note: plain-HTTP redirect on port ${HTTP_PORT} not available (${err.code}); use ${url} directly.`));
  redirect.listen(HTTP_PORT, HOST);
}

server.on('listening', () => {
  console.log(`${new Date().toLocaleString()}  Jetpace TC Generator running at ${url}  (Ctrl+C to stop)${tls ? '' : '  [no certificates: plain HTTP; run "npm run cert" for HTTPS]'}`);
  openBrowser();
});

// Already running (e.g. started at sign-in, or the 5-minute watchdog task found it up):
// quietly step aside; with --open, open the browser on the running copy instead.
server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  if (process.argv.includes('--open')) console.log(`TC Generator is already running at ${url}`);
  openBrowser();
  process.exit(0);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    server.close();
    await closeBrowser();
    process.exit(0);
  });
}
