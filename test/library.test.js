import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { listPdfs, resolvePdf, cleanPdfName, savePdf } from '../lib/library.js';

let root;

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-lib-'));
  await fs.mkdir(path.join(root, 'Manuals'));
  await fs.writeFile(path.join(root, 'RTD MODBUS MAPING.pdf'), 'x');
  await fs.writeFile(path.join(root, '96x48 Modbus Mapping.PDF'), 'xx');
  await fs.writeFile(path.join(root, 'notes.txt'), 'not a pdf');
  await fs.writeFile(path.join(root, 'Manuals', 'CO Manual.pdf'), 'xxx');
});

after(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

test('lists only PDFs, including sub-folders, sorted by name', async () => {
  const files = await listPdfs(root);
  assert.deepEqual(files.map((f) => f.path), ['96x48 Modbus Mapping.PDF', 'Manuals/CO Manual.pdf', 'RTD MODBUS MAPING.pdf']);
  assert.deepEqual(files.map((f) => f.name), ['96x48 Modbus Mapping', 'CO Manual', 'RTD MODBUS MAPING']);
  assert.equal(files[1].folder, 'Manuals');
  assert.equal(files[1].size, 3);
});

test('a missing library folder is reported, not shown as empty', async () => {
  await assert.rejects(listPdfs(path.join(root, 'nope')), /Library folder not found/);
});

test('only PDFs inside the library folder can be served', () => {
  assert.equal(resolvePdf(root, 'Manuals/CO Manual.pdf'), path.join(root, 'Manuals', 'CO Manual.pdf'));
  for (const bad of ['', '../secret.pdf', '..\\..\\Windows\\win.ini', 'notes.txt', 'Manuals/../../x.pdf', path.join(root, '..', 'x.pdf'), 'C:\\Windows\\system.pdf']) {
    assert.throws(() => resolvePdf(root, bad), /No such document/, bad);
  }
});

test('upload names: folders and forbidden characters are stripped, only .pdf accepted', () => {
  assert.equal(cleanPdfName(String.raw`C:\Users\x\New  Manual.pdf`), 'New Manual.pdf');
  assert.equal(cleanPdfName('../../evil.PDF'), 'evil.PDF');
  assert.equal(cleanPdfName('a<b>:c?.pdf'), 'a b c .pdf');
  for (const bad of ['', 'notes.txt', 'report.pdf.exe', '.pdf', 'x'.repeat(200) + '.pdf']) {
    assert.throws(() => cleanPdfName(bad), bad);
  }
});

test('upload: saves real PDFs into the upload folder, refuses non-PDF content and silent overwrites', async () => {
  const pdf = Buffer.from('%PDF-1.7\nhello');
  const saved = await savePdf(root, 'Manuals', 'New Guide.pdf', pdf);
  assert.deepEqual(saved, { path: 'Manuals/New Guide.pdf', name: 'New Guide.pdf', size: pdf.length, replaced: false });
  assert.ok((await listPdfs(root)).some((f) => f.path === 'Manuals/New Guide.pdf'));

  await assert.rejects(savePdf(root, 'Manuals', 'New Guide.pdf', pdf), (e) => e.code === 'EXISTS');
  const again = await savePdf(root, 'Manuals', 'New Guide.pdf', Buffer.from('%PDF-1.7\nv2'), { replace: true });
  assert.equal(again.replaced, true);
  assert.equal(await fs.readFile(path.join(root, 'Manuals', 'New Guide.pdf'), 'utf8'), '%PDF-1.7\nv2');

  await assert.rejects(savePdf(root, '', 'fake.pdf', Buffer.from('MZ this is a program')), /not a PDF/);
  await assert.rejects(savePdf(root, '', 'empty.pdf', Buffer.alloc(0)), /empty/);
  await assert.rejects(savePdf(root, '../outside', 'x.pdf', pdf), /No such document/);
  // Nothing half-written is left behind.
  assert.deepEqual((await fs.readdir(path.join(root, 'Manuals'))).filter((n) => n.endsWith('.uploading')), []);
});
