// Word (.docx) copies of issued certificates. Word on the server PC opens the certificate's
// PDF and saves it as an editable .docx next to it in output\. Conversions run one at a
// time (Word is a single desktop app) and each result is kept, so a second download is instant.

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT } from './paths.js';

const SCRIPT = path.join(ROOT, 'lib', 'pdf-to-docx.ps1');
let queue = Promise.resolve();

function convert(pdf, docx) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, pdf, docx],
      { timeout: 120000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) reject(new Error(`Word could not convert the certificate: ${(stderr || err.message).trim().split('\n')[0]}`));
        else resolve();
      });
  });
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

// Returns the path of the .docx for a PDF, creating it on first request.
export async function docxFor(pdf) {
  const docx = pdf.replace(/\.pdf$/i, '.docx');
  if (await exists(docx)) return docx;
  const job = queue.then(async () => {
    if (!(await exists(docx))) await convert(pdf, docx);
    return docx;
  });
  queue = job.catch(() => {});
  return job;
}
