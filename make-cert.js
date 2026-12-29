// Makes the HTTPS certificates in certs\ using OpenSSL (the one bundled with Git for Windows is found automatically).
//
//   node make-cert.js          create or renew the server certificate
//
// certs\ca.crt          the office's own certificate authority: install this once on each PC
//                       that uses the app, so browsers show the padlock instead of a warning
// certs\ca.key          keep private; it can sign new server certificates
// certs\server.crt/.key what the server presents; covers this PC's name, "localhost" and its
//                       current network addresses. Run this again if the address changes.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(ROOT, 'certs');
const CA_DAYS = 3650;
const SERVER_DAYS = 825; // the longest that every browser accepts

function findOpenssl() {
  const candidates = [
    process.env.OPENSSL,
    'C:/Program Files/Git/usr/bin/openssl.exe',
    'C:/Program Files/Git/mingw64/bin/openssl.exe',
    path.join(process.env.LOCALAPPDATA ?? '', 'Programs/Git/usr/bin/openssl.exe'),
    'openssl',
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      execFileSync(c, ['version'], { stdio: 'ignore' });
      return c;
    } catch {
      // try the next one
    }
  }
  throw new Error('OpenSSL not found. Install Git for Windows (it includes OpenSSL) or set OPENSSL to openssl.exe.');
}

const openssl = findOpenssl();
// Other software (e.g. a PostgreSQL ODBC driver) may set OPENSSL_CONF to a file that does
// not exist, which makes every openssl command fail; use OpenSSL's own default config.
const env = { ...process.env, OPENSSL_CONF: undefined };
const run = (...args) => execFileSync(openssl, args, { stdio: ['ignore', 'pipe', 'pipe'], env });
const file = (name) => path.join(DIR, name);

fs.mkdirSync(DIR, { recursive: true });

if (!fs.existsSync(file('ca.key')) || !fs.existsSync(file('ca.crt'))) {
  console.log('Creating the certificate authority (certs\\ca.crt)...');
  run('req', '-x509', '-newkey', 'rsa:3072', '-sha256', '-nodes', '-days', String(CA_DAYS),
    '-subj', '/CN=Jetpace TC Generator CA/O=Jetpace',
    '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
    '-keyout', file('ca.key'), '-out', file('ca.crt'));
}

// Names and addresses the certificate is valid for.
const hostname = os.hostname();
const ips = Object.values(os.networkInterfaces()).flat()
  .filter((i) => i.family === 'IPv4' && !i.internal)
  .map((i) => i.address);
const sans = [`DNS:localhost`, `DNS:${hostname}`, `DNS:${hostname.toLowerCase()}`, 'IP:127.0.0.1', ...ips.map((ip) => `IP:${ip}`)];
const ext = [
  'basicConstraints=CA:FALSE',
  'keyUsage=critical,digitalSignature,keyEncipherment',
  'extendedKeyUsage=serverAuth',
  `subjectAltName=${[...new Set(sans)].join(',')}`,
].join('\n');
fs.writeFileSync(file('server.ext'), ext + '\n');

console.log('Creating the server certificate for:', [...new Set(sans)].join(', '));
run('req', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${hostname}/O=Jetpace`, '-keyout', file('server.key'), '-out', file('server.csr'));
run('x509', '-req', '-sha256', '-days', String(SERVER_DAYS), '-in', file('server.csr'),
  '-CA', file('ca.crt'), '-CAkey', file('ca.key'), '-CAcreateserial', '-extfile', file('server.ext'), '-out', file('server.crt'));
for (const f of ['server.csr', 'server.ext']) fs.rmSync(file(f), { force: true });

fs.writeFileSync(file('Install CA certificate.bat'), [
  '@echo off',
  'rem Trusts the office TC Generator certificate on this PC (current user), so the browser shows a padlock.',
  'rem Windows asks you to confirm. Run once per PC.',
  'certutil -user -addstore Root "%~dp0ca.crt"',
  'pause',
  '',
].join('\r\n'));

console.log(`Done. Server certificate valid ${SERVER_DAYS} days. Restart the TC Generator to use it.`);
console.log('On each PC that uses the app, run certs\\"Install CA certificate.bat" once (or import ca.crt into Trusted Root Certification Authorities).');
