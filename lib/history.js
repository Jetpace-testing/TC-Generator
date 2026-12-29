// Record of every certificate issued: the inputs (so it can be reloaded and
// reissued for the next customer) and the PDF file it produced.

import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './paths.js';

const HISTORY_DIR = path.join(DATA_DIR, 'history');
const ID = /^[0-9]{8}-[0-9]{6}-[a-z0-9]{4}$/;

export function newId(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `${stamp}-${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
}

export async function saveRecord(record) {
  await fs.mkdir(HISTORY_DIR, { recursive: true });
  await fs.writeFile(path.join(HISTORY_DIR, `${record.id}.json`), JSON.stringify(record, null, 2));
}

export async function listRecords() {
  let files;
  try {
    files = await fs.readdir(HISTORY_DIR);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const records = [];
  for (const f of files.filter((f) => f.endsWith('.json'))) {
    try {
      const r = JSON.parse(await fs.readFile(path.join(HISTORY_DIR, f), 'utf8'));
      records.push({
        id: r.id,
        createdAt: r.createdAt,
        issuedBy: r.issuedBy ?? '',
        templateId: r.templateId,
        templateName: r.templateName,
        customer: r.customer,
        serials: r.input?.serials?.length ?? 0,
        serialRange: r.serialRange,
        file: r.file,
      });
    } catch {
      // A damaged record should not hide the others.
    }
  }
  return records.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export async function getRecord(id) {
  if (!ID.test(id)) throw new Error('Bad history id');
  return JSON.parse(await fs.readFile(path.join(HISTORY_DIR, `${id}.json`), 'utf8'));
}
