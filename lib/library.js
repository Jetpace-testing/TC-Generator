// The document library: PDFs in a folder on the server PC (set in library.json),
// listed, previewed and downloaded from the Library page. The folder is read on
// every request, so files added or removed there show up straight away.

import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT, DATA_DIR } from './paths.js';

const CONFIG_FILE = path.join(ROOT, 'library.json');
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

// library.json: "folder" is the library; "uploadFolder" (optional, relative to it) is
// where uploaded documents are saved.
export async function libraryConfig() {
  // TC_LIBRARY_DIR points a trial copy at another folder without touching library.json.
  if (process.env.TC_LIBRARY_DIR) {
    return { folder: path.resolve(process.env.TC_LIBRARY_DIR), uploadFolder: process.env.TC_LIBRARY_UPLOAD ?? '', title: 'Library' };
  }
  try {
    const c = JSON.parse(await fs.readFile(CONFIG_FILE, 'utf8'));
    return {
      folder: c.folder ? path.resolve(c.folder) : null,
      uploadFolder: c.uploadFolder ?? '',
      title: c.title ?? 'Library',
    };
  } catch (e) {
    if (e.code === 'ENOENT') return { folder: null, uploadFolder: '', title: 'Library' };
    throw new Error(`library.json: ${e.message}`);
  }
}

// A safe file name for an uploaded document: no folders, no characters Windows
// forbids, always ending in .pdf.
export function cleanPdfName(name) {
  const base = String(name ?? '').split(/[\\/]/).pop()
    .replace(/[<>:"|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  if (!/\.pdf$/i.test(base) || base.length <= 4) throw new Error('Only PDF files can be uploaded.');
  if (base.length > 150) throw new Error('The file name is too long.');
  return base;
}

// Saves an uploaded PDF into the library. An existing document is only replaced when
// `replace` is set; otherwise the error has code "EXISTS".
export async function savePdf(root, uploadFolder, name, data, { replace = false } = {}) {
  const fileName = cleanPdfName(name);
  if (!Buffer.isBuffer(data) || data.length === 0) throw new Error('The file is empty.');
  if (data.length > MAX_UPLOAD_BYTES) throw new Error('The file is larger than 100 MB.');
  if (data.subarray(0, 1024).indexOf('%PDF-') === -1) throw new Error(`"${fileName}" is not a PDF file.`);

  const rel = uploadFolder ? `${uploadFolder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')}/${fileName}` : fileName;
  const full = resolvePdf(root, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  let existed = true;
  try {
    await fs.access(full);
  } catch {
    existed = false;
  }
  if (existed && !replace) throw Object.assign(new Error(`"${fileName}" is already in the library.`), { code: 'EXISTS' });

  // Write beside the target first, so a failed upload never leaves half a document.
  const tmp = `${full}.uploading`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, full);
  return { path: rel, name: fileName, size: data.length, replaced: existed };
}

export async function logLibraryChange(what, by) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.appendFile(path.join(DATA_DIR, 'library-changes.log'), `${new Date().toISOString()}  ${what}  (by ${by ?? 'unknown'})\n`);
}

// Every PDF under `root`, including sub-folders, sorted by name.
export async function listPdfs(root) {
  const files = [];
  async function walk(dir, rel) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (rel === '') throw new Error(`Library folder not found: ${root}`);
      return; // an unreadable sub-folder should not hide the rest
    }
    for (const e of entries) {
      const relPath = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        await walk(path.join(dir, e.name), relPath);
      } else if (e.isFile() && e.name.toLowerCase().endsWith('.pdf')) {
        const st = await fs.stat(path.join(dir, e.name));
        files.push({
          path: relPath,
          name: e.name.replace(/\.pdf$/i, '').replace(/\s+/g, ' ').trim(),
          folder: rel,
          size: st.size,
          modified: st.mtime.toISOString(),
        });
      }
    }
  }
  await walk(root, '');
  return files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

// Turns a path from the browser into a file inside `root`, or throws.
// Only PDFs inside the library folder can ever be served.
export function resolvePdf(root, relPath) {
  const rel = String(relPath ?? '');
  const full = path.resolve(root, rel);
  const inside = full.startsWith(path.resolve(root) + path.sep);
  if (!rel || !inside || !full.toLowerCase().endsWith('.pdf')) throw new Error('No such document.');
  return full;
}
