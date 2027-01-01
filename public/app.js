import { serialRange, parseSerialList, todayIso } from '/lib/format.js';
import { fill, defaultFieldValues, applyDerivedFields, applyComputed, isTicked, shown } from '/lib/certificate.js';

const $ = (sel, el = document) => el.querySelector(sel);
const h = (tag, attrs = {}, ...children) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
};

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    location.replace('/login'); // session expired
    throw new Error('Please sign in.');
  }
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

function toast(html, ms = 4000) {
  const el = $('#toast');
  el.innerHTML = html;
  el.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove('show'), ms);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------------------------------------------------------------------------
// State. One draft per certificate type is kept in the browser so a refresh
// never loses readings that were typed in.

let T = null; // the loaded template
let S = null; // { fields, serialsText, gen, points, readings, options, manual }

// Bump the version to discard everyone's saved drafts after a change in the draft format.
const draftKey = (id) => `tc-draft:v2:${id}`;

function saveDraft() {
  try {
    localStorage.setItem(draftKey(T.id), JSON.stringify(S));
  } catch {
    // Storage full or blocked: the form still works, only the draft is lost.
  }
}

function loadDraft(id) {
  try {
    return JSON.parse(localStorage.getItem(draftKey(id)) ?? 'null');
  } catch {
    return null;
  }
}

function freshState() {
  const gen = { prefix: T.serials?.prefix ?? '', start: T.serials?.start ?? '01', count: T.serials?.count ?? 1 };
  let serialsText = '';
  try {
    serialsText = serialRange(gen.prefix, gen.start, gen.count).join('\n');
  } catch {
    // Bad defaults: leave the list empty.
  }
  return {
    fields: defaultFieldValues(T),
    serialsText,
    gen,
    points: Object.fromEntries(T.tables.map((t) => [t.key, structuredClone(t.points ?? [{}])])),
    readings: [],
    options: { letterhead: true, signature: true, uuc: Boolean(T.uuc?.on), uucOutput: T.uuc?.output ?? '' },
    manual: [], // derived fields the user has overwritten by hand
    defaults: defaultFieldValues(T), // what the defaults were, to notice when they change
  };
}

const serials = () => parseSerialList(S.serialsText);
// The entered fields plus what the certificate works out from them (e.g. the unit a variant prints).
const scope = () => applyComputed(T, { ...S.fields });
const unitValues = (t) => (t.values ?? []).filter((v) => v.source === 'unit');
const pointValues = (t) => (t.values ?? []).filter((v) => v.source === 'point');

function payload() {
  return {
    templateId: T.id,
    fields: S.fields,
    serials: serials(),
    points: S.points,
    readings: S.readings,
    options: S.options,
  };
}

// ---------------------------------------------------------------------------
// Form

function renderForm() {
  const form = $('#form');
  form.replaceChildren(
    optionsCard(),
    serialsCard(),
    ...fieldCards(),
    ...T.tables.filter((t) => shown(t.showIf, S.fields) && pointValues(t).some((v) => !v.hidden)).map(pointsCard),
    readingsCard(),
  );
}

function optionsCard() {
  const lh = T.letterheadStatus;
  const missing = !lh.header && !lh.footer;
  return h('div', { class: 'card' },
    h('h3', {}, 'Printing'),
    h('div', { class: 'checks' },
      h('label', {},
        h('input', { type: 'checkbox', checked: S.options.letterhead, onchange: (e) => { S.options.letterhead = e.target.checked; changed(); } }),
        lh.stamp ? 'Print letterhead and stamp (untick for pre-printed paper)' : 'Print letterhead (untick for pre-printed paper)'),
      lh.hasSignatureSlot && h('label', {},
        h('input', { type: 'checkbox', checked: S.options.signature, onchange: (e) => { S.options.signature = e.target.checked; changed(); } }),
        'Include signature image'),
    ),
    missing && h('p', { class: 'hint' },
      `No letterhead images found in the "${lh.folder}" folder, so the top of the page is left blank. `,
      'Put header.png and footer.png there to print the letterhead.'),
    T.layout === 'jetpace' && h('div', { class: 'row', style: 'margin-top:10px' },
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: S.options.uuc, onchange: (e) => { S.options.uuc = e.target.checked; renderForm(); changed(); } }),
        'Print "Details of the UUC output" box'),
      S.options.uuc && h('div', { class: 'field', style: 'width:260px' },
        h('label', {}, 'Outputs, separated by commas (e.g. RS485, BUZZER)'),
        h('input', { value: S.options.uucOutput ?? '', placeholder: 'RS485', oninput: (e) => { S.options.uucOutput = e.target.value; changed(); } })),
    ),
  );
}

function serialsCard() {
  const count = h('span', { class: 'hint' });
  const updateCount = () => {
    const list = serials();
    count.textContent = `${list.length} serial number${list.length === 1 ? '' : 's'}` +
      (T.pageMode === 'batch' ? ', one certificate for the whole batch' : `, ${list.length} page${list.length === 1 ? '' : 's'}`);
  };
  const gen = (key, label, attrs = {}) => h('div', { class: 'field' },
    h('label', {}, label),
    h('input', { value: S.gen[key], ...attrs, oninput: (e) => { S.gen[key] = e.target.value; saveDraft(); } }));
  const textarea = h('textarea', {
    id: 'serials',
    placeholder: 'One serial number per line',
    oninput: (e) => { S.serialsText = e.target.value; updateCount(); changed({ rerenderReadings: true }); },
  });
  textarea.value = S.serialsText;
  updateCount();
  return h('div', { class: 'card' },
    h('h3', {}, 'Serial numbers'),
    h('div', { class: 'row' },
      gen('prefix', 'Prefix'),
      gen('start', 'First number'),
      gen('count', 'Quantity', { type: 'number', min: 1, max: 1000 }),
      h('button', {
        onclick: () => {
          try {
            S.serialsText = serialRange(S.gen.prefix, S.gen.start, S.gen.count).join('\n');
            textarea.value = S.serialsText;
            updateCount();
            changed({ rerenderReadings: true });
          } catch (e) {
            toast(esc(e.message));
          }
        },
      }, 'Fill list'),
    ),
    h('p', { class: 'hint' }, 'Fill the list from a range, or type or paste serial numbers, one per line.'),
    textarea,
    count,
  );
}

function fieldInput(f) {
  if (f.type === 'select') {
    // Choosing an option re-draws the form: fields, tables and readings follow the variant.
    const sel = h('select', {
      id: `f-${f.key}`,
      onchange: (e) => { S.fields[f.key] = e.target.value; renderForm(); changed(); },
    }, (f.options ?? []).map((o) => h('option', { value: o.value }, o.label)));
    sel.value = S.fields[f.key] ?? f.default ?? '';
    return h('div', { class: 'field', style: 'grid-column: 1 / -1' }, h('label', { for: `f-${f.key}` }, f.label), sel);
  }
  if (f.type === 'checkbox') {
    // Ticking it greys out the fields listed in "disables".
    return h('div', { class: 'field' },
      h('label', { class: 'check', style: 'margin-top:18px;color:var(--text)' },
        h('input', {
          type: 'checkbox',
          checked: isTicked(S.fields[f.key]),
          onchange: (e) => { S.fields[f.key] = e.target.checked ? '1' : ''; renderForm(); changed(); },
        }),
        f.label));
  }
  const derived = Boolean(f.autoFrom);
  const greyedBy = T.fields.find((c) => c.type === 'checkbox' && c.disables?.includes(f.key) && isTicked(S.fields[c.key]));
  const input = h('input', {
    type: f.type === 'date' ? 'date' : 'text',
    inputmode: f.type === 'number' ? 'decimal' : undefined,
    value: S.fields[f.key] ?? '',
    disabled: Boolean(greyedBy),
    title: greyedBy ? `Not used while "${greyedBy.label}" is ticked` : undefined,
    'data-field': f.key,
    oninput: (e) => {
      S.fields[f.key] = e.target.value;
      if (derived && !S.manual.includes(f.key)) S.manual.push(f.key);
      updateDerived();
      changed();
    },
  });
  return h('div', { class: `field${f.required ? ' required' : ''}${derived ? ' auto' : ''}` },
    h('label', { for: `f-${f.key}` }, f.label),
    Object.assign(input, { id: `f-${f.key}` }),
    derived && h('p', { class: 'hint' }, 'Worked out automatically, but you can change it'));
}

// Recomputes fields such as the due date, unless the user typed their own.
function updateDerived() {
  const auto = Object.fromEntries(T.fields.filter((f) => f.autoFrom && !S.manual.includes(f.key)).map((f) => [f.key, '']));
  const next = applyDerivedFields(T, { ...S.fields, ...auto });
  for (const key of Object.keys(auto)) {
    S.fields[key] = next[key];
    const el = document.querySelector(`[data-field="${key}"]`);
    if (el) el.value = next[key];
  }
}

function fieldCards() {
  const groups = new Map();
  for (const f of T.fields) {
    if (!shown(f.showIf, S.fields)) continue; // not used by the chosen variant
    const g = f.group ?? 'Details';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(f);
  }
  return [...groups].map(([name, fields]) =>
    h('div', { class: 'card' }, h('h3', {}, name), h('div', { class: 'fields' }, fields.map(fieldInput))));
}

// Batch values of a table: the test points, and per-point values typed once for all
// units (e.g. the reference reading). Tables with "fixedPoints" keep their rows.
function pointsCard(t) {
  const cols = pointValues(t).filter((v) => !v.hidden);
  const rows = S.points[t.key];
  const fixed = Boolean(t.fixedPoints);
  const rowLabel = (p, r) => (fixed && t.pointLabel ? fill(t.pointLabel, { ...scope(), ...p }) : String(r + 1));
  const body = h('tbody', {}, rows.map((p, r) => !shown(p.showIf ?? t.points?.[r]?.showIf, S.fields) ? null : h('tr', {},
    h('td', { class: fixed ? 'serial' : 'idx' }, rowLabel(p, r)),
    cols.map((v) => h('td', {}, h('input', {
      value: p[v.key] ?? '',
      oninput: (e) => { p[v.key] = e.target.value; changed({ rerenderReadings: true, keepFocus: true }); },
    }))),
    !fixed && h('td', { class: 'act' }, h('button', {
      class: 'small ghost',
      title: 'Remove row',
      disabled: rows.length <= 1,
      onclick: () => {
        rows.splice(r, 1);
        // Keep each unit's readings lined up with the remaining rows.
        for (const u of S.readings) u?.[t.key]?.splice(r, 1);
        renderForm();
        changed();
      },
    }, '✕')),
  )));
  return h('div', { class: 'card' },
    h('h3', {}, t.title ?? t.key),
    h('div', { class: 'tbl-wrap' },
      h('table', { class: 'edit' },
        h('thead', {}, h('tr', {}, h('th', {}, fixed ? '' : '#'), cols.map((v) => h('th', {}, fill(v.label ?? v.key, scope()))), !fixed && h('th', {}))),
        body)),
    (!fixed || t.pointsFromRange) && h('div', { class: 'row', style: 'margin-top:8px' },
      !fixed && h('button', { class: 'small', onclick: () => { rows.push({}); renderForm(); changed(); } }, '+ Add row'),
      t.pointsFromRange && h('button', { class: 'small', onclick: () => fillPointsFromRange(t) },
        `Fill ${t.pointsFromRange.count ?? 5} points from range`),
    ),
  );
}

// Spreads the test points evenly over the range typed in the form, e.g. 0-20 m/s -> 0, 5, 10, 15, 20.
// Only the test plan is filled; readings are always typed from the bench.
function fillPointsFromRange(t) {
  const { value, lo, hi, count = 5 } = t.pointsFromRange;
  const a = Number(S.fields[lo]);
  const b = Number(S.fields[hi]);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return toast('Enter the range first.');
  S.points[t.key] = Array.from({ length: count }, (_, i) => {
    const v = a + (b - a) * i / (count - 1);
    return { [value]: String(Math.round(v * 1000) / 1000) };
  });
  S.readings = []; // the old readings belonged to the old points
  renderForm();
  changed();
}

// One row per serial number, one column per reading, like a spreadsheet. A template whose
// table has "readingsPerRow" gets one line per table row under each serial number instead,
// laid out like the printed table (e.g. ten displays on one certificate).
// Enter moves down; pasting a block from Excel fills across and down.
function readingColumns() {
  const cols = [];
  for (const t of T.tables) {
    const uv = unitValues(t);
    if (!uv.length || !shown(t.showIf, S.fields)) continue;
    S.points[t.key].forEach((p, r) => {
      if (!shown(p.showIf ?? t.points?.[r]?.showIf, S.fields)) return;
      const pointVars = Object.fromEntries(pointValues(t).map((v) => [v.key, fill(p[v.key] ?? '', scope())]));
      const pointLabel = fill(t.pointLabel ?? `Point ${r + 1}`, { ...scope(), ...pointVars, n: String(r + 1) });
      uv.forEach((v, i) => cols.push({
        t, r, v, first: i === 0, span: uv.length, pointLabel,
        label: fill(v.label ?? v.key, { ...scope(), ...pointVars }),
      }));
    });
  }
  return cols;
}

function readingsCard() {
  if (T.pageMode === 'batch') return null;
  const cols = readingColumns();
  if (!cols.length) return null;
  const list = serials();
  const multi = cols.some((c) => c.span > 1);
  const perRow = cols.every((c) => c.t.readingsPerRow);
  const perLine = perRow ? cols[0].span : cols.length;

  const head = perRow ? h('thead', {}, h('tr', {},
    h('th', {}, 'Serial no.'), h('th', {}, '#'), cols.slice(0, perLine).map((c) => h('th', {}, c.label)),
  )) : h('thead', {},
    h('tr', {},
      h('th', { rowspan: multi ? 2 : 1 }, 'Serial no.'),
      cols.filter((c) => c.first).map((c) => h('th', { colspan: c.span },
        `${c.t.title ? `${shortTitle(c.t)}: ` : ''}${c.pointLabel}${c.span === 1 ? ` — ${c.label}` : ''}`))),
    multi && h('tr', {}, cols.map((c) => h('th', {}, c.label))),
  );

  const cell = (c, ci, u) => h('td', {}, h('input', {
      inputmode: c.v.text ? 'text' : 'decimal',
      value: S.readings[u]?.[c.t.key]?.[c.r]?.[c.v.key] ?? '',
      'data-u': u,
      'data-c': ci,
      'data-t': c.t.key,
      'data-r': c.r,
      'data-k': c.v.key,
      oninput: (e) => { setReading(u, c, e.target.value); changed({ keepFocus: true }); },
      onkeydown: (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        focusCell(...cellBelow(u, ci, e.shiftKey ? -1 : 1, perLine, cols.length));
      },
      onpaste: (e) => pasteBlock(e, u, ci, cols, list.length, perLine),
    }));
  const body = h('tbody', {}, list.map((serial, u) => {
    if (!perRow) return h('tr', {}, h('td', { class: 'serial' }, serial), cols.map((c, ci) => cell(c, ci, u)));
    return Array.from({ length: cols.length / perLine }, (_, line) => h('tr', {},
      line === 0 && h('td', { class: 'serial', rowspan: cols.length / perLine }, serial),
      h('td', { class: 'idx' }, String(cols[line * perLine].r + 1)),
      cols.slice(line * perLine, (line + 1) * perLine).map((c, i) => cell(c, line * perLine + i, u)),
    ));
  }).flat());

  return h('div', { class: 'card' },
    h('h3', {}, 'Readings'),
    h('p', { class: 'hint', style: 'margin:-4px 0 8px' },
      'Type what was measured for each unit (a reading or a deviation, as the column says). Enter moves down; ',
      'you can paste a block copied from Excel. Everything else is calculated. Values outside the permissible error turn red.'),
    list.length
      ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'edit', id: 'readings' }, head, body))
      : h('p', { class: 'hint' }, 'Add serial numbers first.'),
  );
}

const shortTitle = (t) => (t.title ?? t.key).replace(/ points$/i, '');

function setReading(u, c, value) {
  S.readings[u] ??= {};
  S.readings[u][c.t.key] ??= [];
  S.readings[u][c.t.key][c.r] ??= {};
  S.readings[u][c.t.key][c.r][c.v.key] = value.trim();
}

// The cell `down` lines below; past a serial number's last line it goes on to the next one.
function cellBelow(u, ci, down, perLine, count) {
  const lines = count / perLine;
  const line = u * lines + Math.floor(ci / perLine) + down;
  return [Math.floor(line / lines), (((line % lines) + lines) % lines) * perLine + ci % perLine];
}

function focusCell(u, ci) {
  const el = document.querySelector(`#readings input[data-u="${u}"][data-c="${ci}"]`);
  if (el) {
    el.focus();
    el.select();
  }
}

function pasteBlock(e, u0, c0, cols, unitCount, perLine) {
  const text = e.clipboardData.getData('text');
  if (!/[\t\n]/.test(text.trim())) return; // a single value: let the browser paste it
  e.preventDefault();
  const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n');
  lines.forEach((line, du) => {
    line.split('\t').forEach((val, dc) => {
      if (c0 % perLine + dc >= perLine) return;
      const [u, below] = cellBelow(u0, c0, du, perLine, cols.length);
      const ci = below + dc;
      if (u >= unitCount) return;
      setReading(u, cols[ci], val);
      const el = document.querySelector(`#readings input[data-u="${u}"][data-c="${ci}"]`);
      if (el) el.value = val.trim();
    });
  });
  changed({ keepFocus: true });
}

// ---------------------------------------------------------------------------
// Preview

let previewTimer = null;
let previewSeq = 0;

function changed({ rerenderReadings = false } = {}) {
  lastResult = null; // the form no longer matches the saved certificate
  saveDraft();
  if (rerenderReadings) {
    const old = document.querySelector('#readings')?.closest('.card') ?? null;
    const fresh = readingsCard();
    if (old && fresh) old.replaceWith(fresh);
    else if (old) old.remove();
    else if (fresh) $('#form').append(fresh);
  }
  clearTimeout(previewTimer);
  previewTimer = setTimeout(refreshPreview, 350);
}

async function refreshPreview() {
  const seq = ++previewSeq;
  try {
    const { html, warnings, errors } = await api('POST', '/api/preview', payload());
    if (seq !== previewSeq) return;
    showMessages(errors, warnings);
    markBadReadings(warnings);
    const frame = $('#preview');
    const scrollY = frame.contentWindow?.scrollY ?? 0;
    frame.onload = () => {
      fitPreview();
      frame.contentWindow.scrollTo(0, scrollY);
    };
    frame.srcdoc = html;
  } catch (e) {
    if (seq === previewSeq) showMessages([e.message], []);
  }
}

// Scales the A4 pages to the width of the preview pane.
function fitPreview() {
  const frame = $('#preview');
  const doc = frame.contentDocument;
  if (!doc?.body) return;
  const pageWidth = 210 * 96 / 25.4 + 24;
  doc.body.style.zoom = String(Math.min(1.2, (frame.clientWidth - 16) / pageWidth));
}
window.addEventListener('resize', fitPreview);

// The last generated certificate stays visible above the preview until the form changes.
let lastResult = null;

function showResult(r) {
  lastResult = r;
  showMessages([], []);
}

function showMessages(errors = [], warnings = []) {
  const box = $('#messages');
  box.replaceChildren();
  if (lastResult) {
    box.append(h('div', { class: 'ok' },
      h('b', {}, 'Certificate saved: '), lastResult.file, ' — ',
      h('a', { href: lastResult.url, target: '_blank' }, 'Open PDF'), ' · ',
      h('a', { href: lastResult.url, download: lastResult.file }, 'Download PDF'), ' · ',
      h('a', { href: `/api/history/${lastResult.id}/docx`, title: 'Editable Word copy (takes a few seconds the first time)' }, 'Download Word')));
  }
  if (errors.length) box.append(h('div', { class: 'err' }, h('b', {}, 'Before generating: '), h('ul', {}, errors.map((e) => h('li', {}, e)))));
  if (warnings.length) box.append(h('div', {}, h('b', {}, `${warnings.length} reading${warnings.length === 1 ? ' is' : 's are'} outside the permissible error:`), h('ul', {}, warnings.map((w) => h('li', {}, w.message)))));
}

function markBadReadings(warnings) {
  document.querySelectorAll('#readings input.bad').forEach((el) => el.classList.remove('bad'));
  for (const w of warnings) {
    document.querySelectorAll(`#readings input[data-u="${w.unit}"][data-t="${w.table}"][data-r="${w.row}"]`)
      .forEach((el) => { if (!w.inputs?.length || w.inputs.includes(el.dataset.k)) el.classList.add('bad'); });
  }
}

// ---------------------------------------------------------------------------
// Actions

async function selectTemplate(id, state) {
  T = await api('GET', `/api/templates/${encodeURIComponent(id)}`);
  S = state ?? loadDraft(id) ?? freshState();
  S.manual ??= [];
  // Fields added to the template since the draft was saved get their defaults. A field
  // the user never edited follows the default when the default itself changes.
  const defaults = defaultFieldValues(T);
  for (const f of T.fields) {
    if (!(f.key in S.fields)) S.fields[f.key] = defaults[f.key];
    else if (f.type !== 'date' && S.defaults && S.fields[f.key] === S.defaults[f.key] && defaults[f.key] !== S.defaults[f.key]) {
      S.fields[f.key] = defaults[f.key];
    }
  }
  S.defaults = defaults;
  for (const t of T.tables) {
    const fresh = structuredClone(t.points ?? [{}]);
    const saved = Array.isArray(S.points[t.key]) ? S.points[t.key] : null;
    if (!saved) {
      S.points[t.key] = fresh;
    } else if (t.fixedPoints) {
      // Fixed rows always come from the template; only the values typed on the form are kept.
      const typed = pointValues(t).filter((v) => !v.hidden).map((v) => v.key);
      S.points[t.key] = fresh.map((p, i) => ({
        ...p,
        ...Object.fromEntries(typed.filter((k) => saved[i]?.[k] !== undefined).map((k) => [k, saved[i][k]])),
      }));
    }
  }
  $('#template').value = id;
  try {
    localStorage.setItem('tc-last-template', id);
  } catch {
    // Not important.
  }
  renderForm();
  changed();
}

async function generate() {
  const btn = $('#btn-generate');
  let check;
  try {
    check = await api('POST', '/api/preview', payload());
  } catch (e) {
    return toast(esc(e.message));
  }
  if (check.errors.length) {
    showMessages(check.errors, check.warnings);
    return toast('Fill in the missing details first.');
  }
  if (check.warnings.length &&
      !confirm(`${check.warnings.length} reading(s) are outside the permissible error:\n\n${check.warnings.slice(0, 8).map((w) => w.message).join('\n')}${check.warnings.length > 8 ? '\n…' : ''}\n\nGenerate the certificate anyway?`)) {
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Generating…';
  // Open the tab now, while the click still counts as a user action; browsers block
  // windows opened after the PDF has finished (a few seconds later) as pop-ups.
  const tab = window.open('', '_blank');
  if (tab) tab.document.write('<title>Generating…</title><p style="font-family:sans-serif">Generating the certificate…</p>');
  try {
    const r = await api('POST', '/api/generate', payload());
    if (tab) tab.location = r.url;
    showResult(r);
    toast(`Saved <b>${esc(r.file)}</b>`, 5000);
  } catch (e) {
    if (tab) tab.close();
    toast(esc(e.message), 7000);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Generate PDF';
  }
}

async function openHistory() {
  const dlg = $('#history');
  const table = $('#history-table');
  table.replaceChildren(h('tr', {}, h('td', {}, 'Loading…')));
  dlg.showModal();
  const records = await api('GET', '/api/history');
  if (!records.length) return table.replaceChildren(h('tr', {}, h('td', {}, 'No certificates generated yet.')));
  table.replaceChildren(
    h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'By'), h('th', {}, 'Customer'), h('th', {}, 'Certificate'), h('th', {}, 'Serial numbers'), h('th', {})),
    ...records.map((r) => h('tr', {},
      h('td', {}, new Date(r.createdAt).toLocaleString()),
      h('td', {}, r.issuedBy),
      h('td', {}, r.customer),
      h('td', {}, r.templateName),
      h('td', {}, `${r.serialRange ?? ''} (${r.serials})`),
      h('td', { class: 'actions' },
        h('a', { href: `/output/${encodeURIComponent(r.file)}`, target: '_blank' }, 'PDF'), ' · ',
        h('a', { href: `/api/history/${r.id}/docx`, title: 'Editable Word copy (takes a few seconds the first time)' }, 'Word'), ' ',
        h('button', { class: 'small', onclick: () => reuse(r.id, false) }, 'Reuse details'), ' ',
        h('button', { class: 'small ghost', onclick: () => reuse(r.id, true) }, 'Exact copy')),
    )),
  );
}

async function reuse(id, exact) {
  const rec = await api('GET', `/api/history/${id}`);
  const t = await api('GET', `/api/templates/${encodeURIComponent(rec.templateId)}`);
  const fields = { ...rec.input.fields };
  if (!exact) for (const f of t.fields) if (f.type === 'date' && f.default === 'today') fields[f.key] = todayIso();
  const state = {
    fields: exact ? fields : applyDerivedFields(t, { ...fields, ...Object.fromEntries(t.fields.filter((f) => f.autoFrom).map((f) => [f.key, ''])) }),
    serialsText: rec.input.serials.join('\n'),
    gen: { prefix: t.serials?.prefix ?? '', start: t.serials?.start ?? '01', count: rec.input.serials.length },
    points: rec.input.points,
    readings: exact ? rec.input.readings : [],
    options: rec.input.options,
    manual: [],
  };
  $('#history').close();
  await selectTemplate(rec.templateId, state);
  toast(exact ? 'Loaded an exact copy.' : 'Details loaded. Change the customer, serial numbers and readings.');
}

// ---------------------------------------------------------------------------
// Account menu, password change and user management

function formError(form, message) {
  form.querySelector('[data-error]').textContent = message ?? '';
}

async function setupAccount() {
  const { user } = await api('GET', '/api/auth/status');
  const menu = $('#menu');
  $('#btn-user').textContent = `${user.name} ▾`;
  $('#btn-user').addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
  document.addEventListener('click', () => { menu.hidden = true; });
  menu.addEventListener('click', (e) => e.stopPropagation());
  $('#btn-logout').addEventListener('click', async () => { await api('POST', '/api/auth/logout'); location.replace('/login'); });
  $('#btn-password').addEventListener('click', () => { menu.hidden = true; $('#password-form').reset(); formError($('#password-form')); $('#password-dialog').showModal(); });
  if (user.admin) {
    $('#btn-users').hidden = false;
    $('#btn-users').addEventListener('click', () => { menu.hidden = true; openUsers().catch((e) => toast(esc(e.message))); });
  }
  api('GET', '/api/info').then((info) => {
    $('#net-info').replaceChildren(
      info.network && info.addresses.length
        ? h('div', {}, 'Others in the office can open: ', ...info.addresses.map((a) => h('div', {}, h('code', {}, a))))
        : h('div', {}, 'Available on this PC only.'),
    );
  }).catch(() => {});

  document.querySelectorAll('dialog [data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

  $('#password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.password.value !== f.confirm.value) return formError(f, 'The new passwords do not match.');
    try {
      await api('POST', '/api/auth/password', { current: f.current.value, password: f.password.value });
      $('#password-dialog').close();
      toast('Password changed.');
    } catch (err) {
      formError(f, err.message);
    }
  });

  $('#user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('POST', '/api/users', { name: f.name.value.trim(), password: f.password.value, admin: f.admin.checked });
      f.reset();
      formError(f);
      await renderUsers();
      toast('User added.');
    } catch (err) {
      formError(f, err.message);
    }
  });
}

async function openUsers() {
  await renderUsers();
  $('#users-dialog').showModal();
}

async function renderUsers() {
  const users = await api('GET', '/api/users');
  $('#users-table').replaceChildren(
    h('tr', {}, h('th', {}, 'User name'), h('th', {}, 'Role'), h('th', {}, 'Added'), h('th', {})),
    ...users.map((u) => h('tr', {},
      h('td', {}, u.name),
      h('td', {}, u.admin ? 'Administrator' : 'User'),
      h('td', {}, u.createdAt ? new Date(u.createdAt).toLocaleDateString() : ''),
      h('td', { class: 'actions' },
        h('button', { class: 'small', onclick: () => resetUserPassword(u.name) }, 'Reset password'), ' ',
        h('button', { class: 'small ghost', onclick: () => removeUser(u.name) }, 'Delete')),
    )),
  );
}

async function resetUserPassword(name) {
  const password = prompt(`New password for "${name}" (at least 8 characters):`);
  if (password === null) return;
  try {
    await api('POST', `/api/users/${encodeURIComponent(name)}/password`, { password });
    toast(`Password for ${esc(name)} changed. They will need to sign in again.`);
  } catch (e) {
    toast(esc(e.message));
  }
}

async function removeUser(name) {
  if (!confirm(`Delete the user "${name}"? Certificates they issued are kept.`)) return;
  try {
    await api('DELETE', `/api/users/${encodeURIComponent(name)}`);
    await renderUsers();
  } catch (e) {
    toast(esc(e.message));
  }
}

// ---------------------------------------------------------------------------

async function init() {
  await setupAccount();
  const list = await api('GET', '/api/templates');
  const select = $('#template');
  const families = [...new Set(list.map((t) => t.family))];
  select.replaceChildren(...families.map((fam) => h('optgroup', { label: fam || 'Other' },
    list.filter((t) => t.family === fam).map((t) => h('option', { value: t.id }, t.name)))));
  select.addEventListener('change', () => selectTemplate(select.value));

  $('#btn-generate').addEventListener('click', generate);
  $('#btn-history').addEventListener('click', () => openHistory().catch((e) => toast(esc(e.message))));
  $('#history').addEventListener('click', (e) => { if (e.target.matches('[data-close]')) $('#history').close(); });
  $('#btn-defaults').addEventListener('click', async () => {
    if (!confirm(`Save the current details (not dates or readings) as the defaults for "${T.name}"?`)) return;
    await api('PUT', `/api/templates/${T.id}/defaults`, { fields: S.fields, points: S.points, serials: S.gen });
    toast('Saved as defaults.');
  });
  $('#btn-clear').addEventListener('click', async () => {
    if (!confirm('Clear the form, including all readings, and start from the defaults?')) return;
    try {
      localStorage.removeItem(draftKey(T.id));
    } catch {
      // Ignore.
    }
    await selectTemplate(T.id);
  });

  let last = null;
  try {
    last = localStorage.getItem('tc-last-template');
  } catch {
    // Ignore.
  }
  await selectTemplate(list.some((t) => t.id === last) ? last : list[0].id);
}

init().catch((e) => showMessages([e.message], []));
