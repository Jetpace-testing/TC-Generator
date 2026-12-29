// Loads product templates from templates/<id>/template.json, merged with any
// defaults saved from the app (data/defaults/<id>.json).

import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, DATA_DIR } from './paths.js';

const TEMPLATES_DIR = path.join(ROOT, 'templates');
const LETTERHEADS_DIR = path.join(ROOT, 'letterheads');
const DEFAULTS_DIR = path.join(DATA_DIR, 'defaults');
const ID = /^[a-z0-9][a-z0-9-]*$/;

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' };

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error(`${path.relative(ROOT, file)}: ${e.message}`);
  }
}

export async function listTemplates() {
  const entries = await fs.readdir(TEMPLATES_DIR, { withFileTypes: true });
  const list = [];
  for (const e of entries) {
    if (!e.isDirectory() || !ID.test(e.name)) continue;
    const t = await readJson(path.join(TEMPLATES_DIR, e.name, 'template.json'));
    if (t) list.push({ id: e.name, name: t.name, family: t.family ?? '' });
  }
  return list.sort((a, b) => a.family.localeCompare(b.family) || a.name.localeCompare(b.name));
}

// The template exactly as written in template.json, with saved defaults applied.
// { savedDefaults: false } gives the template exactly as written (used by the tests).
export async function loadTemplate(id, { savedDefaults = true } = {}) {
  if (!ID.test(id)) throw new Error(`Bad template id "${id}"`);
  const t = await readJson(path.join(TEMPLATES_DIR, id, 'template.json'));
  if (!t) throw new Error(`Template "${id}" not found`);
  t.id = id;
  t.fields ??= [];
  t.tables ??= [];

  const saved = savedDefaults ? await readJson(path.join(DEFAULTS_DIR, `${id}.json`)) : null;
  if (saved) {
    for (const f of t.fields) if (saved.fields && f.key in saved.fields) f.default = saved.fields[f.key];
    for (const tb of t.tables) if (saved.points?.[tb.key]) tb.points = saved.points[tb.key];
    if (saved.serials) t.serials = { ...t.serials, ...saved.serials };
  }
  t.letterheadStatus = await letterheadStatus(t);
  return t;
}

// Saves the current form as the starting point for this template. Dates and
// readings are not saved: they change for every certificate.
export async function saveDefaults(template, { fields = {}, points = {}, serials } = {}) {
  const keep = Object.fromEntries(
    template.fields.filter((f) => f.type !== 'date' && f.key in fields).map((f) => [f.key, String(fields[f.key])]),
  );
  const tables = Object.fromEntries(
    template.tables.filter((tb) => Array.isArray(points[tb.key])).map((tb) => [tb.key, points[tb.key]]),
  );
  await fs.mkdir(DEFAULTS_DIR, { recursive: true });
  const data = { fields: keep, points: tables, serials: serials ? { prefix: serials.prefix, start: serials.start } : undefined };
  await fs.writeFile(path.join(DEFAULTS_DIR, `${template.id}.json`), JSON.stringify(data, null, 2));
}

export async function resetDefaults(id) {
  if (!ID.test(id)) throw new Error(`Bad template id "${id}"`);
  await fs.rm(path.join(DEFAULTS_DIR, `${id}.json`), { force: true });
}

function letterheadFiles(t) {
  const lh = t.letterhead ?? {};
  const dir = path.join(LETTERHEADS_DIR, lh.dir ?? t.id);
  return {
    dir,
    header: lh.header && path.join(dir, lh.header),
    footer: lh.footer && path.join(dir, lh.footer),
    signature: lh.signature && path.join(dir, lh.signature),
    stamp: lh.stamp && path.join(dir, lh.stamp),
  };
}

// The letterhead images as raw bytes (for the Word export); null when switched off or missing.
export async function letterheadBuffers(t, options = {}) {
  const files = letterheadFiles(t);
  const read = async (file, on) => (on && file && (await exists(file)) ? fs.readFile(file) : null);
  return {
    header: await read(files.header, options.letterhead),
    footer: await read(files.footer, options.letterhead),
    stamp: await read(files.stamp, options.letterhead),
    signature: await read(files.signature, options.signature),
    headerHeight: t.letterhead?.headerHeight,
    footerHeight: t.letterhead?.footerHeight,
  };
}

async function exists(file) {
  if (!file) return false;
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function letterheadStatus(t) {
  const files = letterheadFiles(t);
  return {
    folder: path.relative(ROOT, files.dir),
    header: await exists(files.header),
    footer: await exists(files.footer),
    signature: await exists(files.signature),
    hasSignatureSlot: Boolean(t.letterhead?.signature),
    stamp: await exists(files.stamp),
  };
}

async function dataUri(file) {
  if (!(await exists(file))) return null;
  const mime = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  return `data:${mime};base64,${(await fs.readFile(file)).toString('base64')}`;
}

// Images for the layout, as data URIs so the HTML is self-contained for the PDF.
// A switched-off letterhead leaves the space blank for pre-printed paper and also
// drops the stamp, which belongs with the letterhead.
export async function letterheadImages(t, options = {}) {
  const files = letterheadFiles(t);
  const lh = t.letterhead ?? {};
  return {
    header: options.letterhead ? await dataUri(files.header) : null,
    footer: options.letterhead ? await dataUri(files.footer) : null,
    stamp: options.letterhead ? await dataUri(files.stamp) : null,
    signature: options.signature ? await dataUri(files.signature) : null,
    headerHeight: lh.headerHeight,
    footerHeight: lh.footerHeight,
  };
}
