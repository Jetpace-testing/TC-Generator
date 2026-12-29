// Library page: search, preview and download the PDFs in the server's library folder.

const $ = (s) => document.querySelector(s);

async function api(url, method = 'GET') {
  const res = await fetch(url, { method });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    location.replace('/login');
    throw new Error('Please sign in.');
  }
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

const fileUrl = (f, download) => `/api/library/file?path=${encodeURIComponent(f.path)}${download ? '&download=1' : ''}`;

function size(bytes) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

let all = [];
let shown = [];
let selected = null; // path of the document in the preview pane
let showFolders = false;

function matches(f, words) {
  const hay = (showFolders ? `${f.name} ${f.folder}` : f.name).toLowerCase();
  return words.every((w) => hay.includes(w));
}

function render() {
  const words = $('#search').value.toLowerCase().split(/\s+/).filter(Boolean);
  shown = all.filter((f) => matches(f, words));
  $('#count').textContent = words.length
    ? `${shown.length} of ${all.length} documents`
    : `${all.length} document${all.length === 1 ? '' : 's'}`;

  const list = $('#files');
  list.replaceChildren(...shown.map((f) => {
    const li = document.createElement('li');
    li.className = `lib-row${f.path === selected ? ' selected' : ''}`;
    li.dataset.path = f.path;

    const info = document.createElement('div');
    info.className = 'lib-info';
    const name = document.createElement('div');
    name.className = 'lib-name';
    name.textContent = f.name;
    const meta = document.createElement('div');
    meta.className = 'lib-meta';
    meta.textContent = [showFolders && f.folder, size(f.size), new Date(f.modified).toLocaleDateString()].filter(Boolean).join(' · ');
    info.append(name, meta);

    const preview = document.createElement('button');
    preview.className = 'small';
    preview.textContent = 'Preview';
    preview.addEventListener('click', (e) => { e.stopPropagation(); show(f); });

    const download = document.createElement('a');
    download.className = 'btn small';
    download.textContent = 'Download';
    download.href = fileUrl(f, true);
    download.setAttribute('download', '');
    download.addEventListener('click', (e) => e.stopPropagation());

    li.append(info, preview, download);
    li.addEventListener('click', () => show(f));
    return li;
  }));
  if (!shown.length) {
    const li = document.createElement('li');
    li.className = 'lib-none';
    li.textContent = all.length ? 'No documents match your search.' : 'The library folder has no PDF files.';
    list.append(li);
  }
}

function show(f) {
  selected = f.path;
  $('#preview-title').textContent = f.name;
  $('#preview-download').href = fileUrl(f, true);
  $('#preview-open').href = fileUrl(f);
  for (const id of ['#preview-download', '#preview-open', '#preview-close', '#viewer']) $(id).hidden = false;
  $('#preview-empty').hidden = true;
  $('#viewer').src = `${fileUrl(f)}#view=FitH`;
  $('#preview-pane').classList.add('open');
  document.querySelectorAll('.lib-row').forEach((li) => li.classList.toggle('selected', li.dataset.path === selected));
}

function closePreview() {
  selected = null;
  $('#viewer').src = 'about:blank';
  for (const id of ['#preview-download', '#preview-open', '#preview-close', '#viewer']) $(id).hidden = true;
  $('#preview-empty').hidden = false;
  $('#preview-title').textContent = 'Preview';
  $('#preview-pane').classList.remove('open');
  document.querySelectorAll('.lib-row.selected').forEach((li) => li.classList.remove('selected'));
}

// Up/Down move through the list like in File Explorer; Esc closes the preview.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return closePreview();
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  if (!shown.length) return;
  e.preventDefault();
  const i = shown.findIndex((f) => f.path === selected);
  const next = shown[Math.min(shown.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))];
  show(next);
  document.querySelector('.lib-row.selected')?.scrollIntoView({ block: 'nearest' });
});

// ---------------------------------------------------------------------------
// Upload

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

async function load() {
  const data = await api('/api/library');
  all = data.files;
  // The sub-folder is only worth showing when the documents are spread over several.
  showFolders = new Set(all.map((f) => f.folder)).size > 1;
  render();
  if (data.note) $('#count').textContent = data.note;
}

function status(lines) {
  $('#upload-status').replaceChildren(...lines.map(({ text, cls }) => {
    const div = document.createElement('div');
    div.textContent = text;
    if (cls) div.className = cls;
    return div;
  }));
}

async function putFile(file, replace) {
  const res = await fetch(`/api/library/file?name=${encodeURIComponent(file.name)}${replace ? '&replace=1' : ''}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    location.replace('/login');
    throw new Error('Please sign in.');
  }
  return { ok: res.ok, status: res.status, data };
}

async function upload(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  const btn = $('#btn-upload');
  btn.disabled = true;
  const results = [];
  let lastPath = null;
  for (const [i, file] of files.entries()) {
    status([...results, { text: `Uploading ${i + 1} of ${files.length}: ${file.name}…` }]);
    try {
      if (!/\.pdf$/i.test(file.name)) throw new Error('only PDF files can be uploaded.');
      if (file.size > MAX_UPLOAD_BYTES) throw new Error('larger than 100 MB.');
      let r = await putFile(file, false);
      if (r.status === 409 && r.data.canReplace &&
          confirm(`"${file.name}" is already in the library.\n\nReplace it with the file you are uploading?`)) {
        r = await putFile(file, true);
      }
      if (!r.ok) throw new Error(r.status === 409 && !r.data.canReplace
        ? 'already in the library. Ask an administrator to replace it.'
        : (r.data.error ?? `upload failed (${r.status}).`));
      lastPath = r.data.path;
      results.push({ text: `${r.data.replaced ? 'Replaced' : 'Added'}: ${file.name}`, cls: 'ok' });
    } catch (e) {
      results.push({ text: `Not uploaded: ${file.name}: ${e.message}`, cls: 'bad' });
    }
  }
  status(results);
  btn.disabled = false;
  $('#upload-input').value = '';
  await load();
  const added = all.find((f) => f.path === lastPath);
  if (added) {
    show(added);
    document.querySelector('.lib-row.selected')?.scrollIntoView({ block: 'nearest' });
  }
}

function setupUpload() {
  $('#btn-upload').addEventListener('click', () => $('#upload-input').click());
  $('#upload-input').addEventListener('change', (e) => upload(e.target.files));
  // Dragging PDF files from Explorer onto the list uploads them too.
  const zone = document.querySelector('.lib-list');
  let depth = 0;
  zone.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; zone.classList.add('dragging'); });
  zone.addEventListener('dragover', (e) => e.preventDefault());
  zone.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; zone.classList.remove('dragging'); } });
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    zone.classList.remove('dragging');
    upload(e.dataTransfer.files);
  });
}

async function init() {
  setupUpload();
  $('#search').addEventListener('input', render);
  $('#preview-close').addEventListener('click', closePreview);
  $('#btn-logout').addEventListener('click', async () => { await api('/api/auth/logout', 'POST'); location.replace('/login'); });
  api('/api/auth/status').then((s) => { $('#who').textContent = s.user?.name ?? ''; }).catch(() => {});
  await load();
}

init().catch((e) => { $('#count').textContent = e.message; });
