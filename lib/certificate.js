// Turns a template (template.json) plus what the user entered into a list of
// certificate pages ready for the layout to print. No HTML here.

import { evaluate, MissingValue } from './expr.js';
import { addToDate, countDecimals, formatDate, formatNumber, todayIso } from './format.js';

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)(?:\|([^}]*))?\}/g;

// Fills "{name}" placeholders from `scope`. "{name|fallback}" prints the fallback when
// the value is blank. If a placeholder listed in `strict` is blank (and has no
// fallback) the whole text is blank: a cell whose reading is missing must print
// empty, not a half-filled "m/s ( mA)".
export function fill(text, scope, strict) {
  let blank = false;
  const out = String(text ?? '').replace(PLACEHOLDER, (_, key, fallback) => {
    const v = scope[key];
    const s = v === undefined || v === null ? '' : String(v);
    if (s.trim() !== '') return s;
    if (fallback !== undefined) return fallback;
    if (strict?.has(key)) blank = true;
    return '';
  });
  return blank ? '' : out;
}

// Starting values for a new certificate: template defaults, "today" resolved,
// derived dates (e.g. due date) filled in.
export function defaultFieldValues(template) {
  const values = {};
  for (const f of template.fields) {
    values[f.key] = f.default === 'today' ? todayIso() : String(f.default ?? '');
  }
  return applyDerivedFields(template, values, { onlyBlank: false });
}

// Fields with "autoFrom" follow another date field, e.g. the calibration due date
// is one year minus one day after the calibration date.
export function applyDerivedFields(template, values, { onlyBlank = true } = {}) {
  const out = { ...values };
  for (const f of template.fields) {
    if (!f.autoFrom) continue;
    if (onlyBlank && String(out[f.key] ?? '').trim() !== '') continue;
    out[f.key] = addToDate(out[f.autoFrom.field], f.autoFrom);
  }
  return out;
}

export function isTicked(v) {
  return v === true || v === '1' || v === 'true';
}

// "showIf" on a field, block, table or table row: { "field": "variant", "in": ["3", "2"] }
// shows it only for those values; a plain field name shows it when that checkbox is ticked.
export function shown(cond, fields) {
  if (!cond) return true;
  if (typeof cond === 'string') return isTicked(fields[cond]);
  const v = String(fields[cond.field] ?? '');
  if (cond.in) return cond.in.includes(v);
  return isTicked(v);
}

// "computed" values: either one of two texts chosen by a condition ("if"/"then"/"else"),
// or several lines joined, each kept only when its own "showIf" holds, or a formula ("expr",
// blank while a number it needs is missing).
function computeValue(c, fields) {
  if (c.expr) {
    try {
      return trimmed(formatNumber(evaluate(c.expr, fields).value, c.decimals ?? 3));
    } catch (e) {
      if (e instanceof MissingValue) return '';
      throw new Error(`Computed value "${c.key}": ${e.message}`);
    }
  }
  if (c.lines) {
    return c.lines.filter((l) => shown(l.showIf, fields)).map((l) => fill(l.text, fields)).join(c.sep ?? '\n');
  }
  return fill(shown(c.if, fields) ? c.then : c.else, fields);
}

// 8 rather than 8.00, but 9.6 stays.
const trimmed = (text) => (text.includes('.') ? text.replace(/\.?0+$/, '') : text);

function printValue(field, raw, template) {
  if (field.type === 'date') return formatDate(raw, field.format || template.dateFormat);
  return raw;
}

function serialInfo(serials) {
  const n = serials.length;
  const first = serials[0];
  const last = serials[n - 1];
  return {
    serialFirst: first,
    serialLast: last,
    serialCount: String(n),
    quantity: n === 1 ? '1 No.' : `${n} Nos.`,
    serialRange: n > 1 ? `${first} to ${last}` : first,
    serialRangeStacked: n > 1 ? `${first}\nto\n${last}` : first,
  };
}

// Header rows for a table. Columns sharing a "group" get a spanning cell above them;
// the other columns span both header rows.
function headerRows(columns, scope) {
  const grouped = columns.some((c) => c.group);
  if (!grouped) return [columns.map((c) => ({ label: fill(c.label, scope), sub: fill(c.sub, scope), colspan: 1, rowspan: 1, width: c.width }))];
  const top = [];
  const bottom = [];
  for (let i = 0; i < columns.length; i++) {
    const c = columns[i];
    if (!c.group) {
      top.push({ label: fill(c.label, scope), sub: fill(c.sub, scope), colspan: 1, rowspan: 2, width: c.width });
      continue;
    }
    let span = 0;
    while (i + span < columns.length && columns[i + span].group === c.group) {
      bottom.push({ label: fill(columns[i + span].label, scope), sub: fill(columns[i + span].sub, scope), colspan: 1, rowspan: 1, width: columns[i + span].width });
      span++;
    }
    top.push({ label: fill(c.group, scope), colspan: span, rowspan: 1 });
    i += span - 1;
  }
  return [top, bottom];
}

function buildTable(t, ctx, unitIndex, scope, warnings) {
  const values = t.values ?? [];
  const points = ctx.input.points?.[t.key] ?? t.points ?? [{}];
  const strict = new Set(values.filter((v) => v.source !== 'point').map((v) => v.key));
  // A fallback text prints only when every table value it shows is there.
  const allValues = new Set(values.map((v) => v.key));

  const rows = points.map((point, r) => {
    // A row can belong to some variants only (e.g. Humidity on a temperature-only display).
    // Hidden rows keep their index, so readings stay with the right point.
    if (!shown(point.showIf ?? t.points?.[r]?.showIf, ctx.fieldsRaw)) return null;
    const raw = {};
    for (const v of values) {
      if (v.source === 'point') {
        // Point values may refer to fields, e.g. "{tHi}", so a range typed once is reused.
        raw[v.key] = fill(point[v.key] ?? '', ctx.fieldsRaw).trim();
      } else if (v.source === 'unit') {
        const entered = unitIndex === null ? '' : ctx.input.readings?.[unitIndex]?.[t.key]?.[r]?.[v.key];
        raw[v.key] = String(entered ?? '').trim();
        if (raw[v.key] !== '') checkLimit(v, t, r, raw, ctx, unitIndex, scope, warnings, raw[v.key]);
      } else if (v.source === 'calc') {
        raw[v.key] = calc(v, t, r, raw, ctx, unitIndex, scope, warnings);
      } else {
        throw new Error(`Table "${t.key}": value "${v.key}" has unknown source "${v.source}"`);
      }
    }
    const rowScope = { ...scope, ...raw, n: String(r + 1) };
    return {
      raw,
      // "else" is printed when "show" comes out blank, e.g. the reading without its mA
      // value when the range is not known.
      cells: (t.columns ?? []).map((c) => ({
        text: fill(c.show, rowScope, strict) || (c.else ? fill(c.else, rowScope, allValues) : ''),
        align: c.align,
        rowspan: 1,
      })),
    };
  }).filter(Boolean);

  // "minRows": numbered blank rows up to that many, as on a pre-printed form.
  while (rows.length < (t.minRows ?? 0)) {
    const rowScope = { ...scope, n: String(rows.length + 1) };
    rows.push({
      raw: {},
      cells: (t.columns ?? []).map((c) => ({ text: fill(c.show, rowScope, allValues), align: c.align, rowspan: 1 })),
    });
  }

  // Merge equal neighbouring cells in columns marked "merge" (e.g. a Range column).
  (t.columns ?? []).forEach((c, ci) => {
    if (!c.merge) return;
    let start = 0;
    for (let r = 1; r < rows.length; r++) {
      if (rows[r].cells[ci].text === rows[start].cells[ci].text) {
        rows[start].cells[ci].rowspan++;
        rows[r].cells[ci].skip = true;
      } else {
        start = r;
      }
    }
  });

  return {
    key: t.key,
    role: t.role,
    caption: fill(t.caption, scope),
    heading: fill(t.heading, scope),
    permissible: fill(t.permissible, scope),
    range: fill(t.range, scope),
    note: fill(t.note, scope),
    columnCount: (t.columns ?? []).length,
    headerRows: headerRows(t.columns ?? [], scope),
    rows,
  };
}

function calc(v, t, r, raw, ctx, unitIndex, scope, warnings) {
  const vars = { ...ctx.fieldsRaw, ...raw };
  let result;
  try {
    result = evaluate(v.expr, vars);
  } catch (e) {
    if (e instanceof MissingValue) return '';
    throw new Error(`Table "${t.key}", value "${v.key}": ${e.message}`);
  }
  // Without explicit decimals, print as many decimals as the most precise input,
  // so 67.3 - 67 prints 0.3 and 99 - 100 prints -1.
  const decimals = v.decimals ?? Math.max(0, ...[...result.used].map((k) => countDecimals(vars[k])));
  let text = formatNumber(result.value, decimals);
  if (v.trim) text = trimmed(text);
  const typed = (t.values ?? []).filter((x) => x.source === 'unit' && result.used.has(x.key)).map((x) => x.key);
  checkLimit(v, t, r, raw, ctx, unitIndex, scope, warnings, text, typed);
  return text;
}

// A value with a "limit" formula (permissible error) is flagged when it exceeds it.
// Applies to typed deviations as well as calculated errors. `inputs` names the typed values
// behind it, so the form can mark just those.
function checkLimit(v, t, r, raw, ctx, unitIndex, scope, warnings, text, inputs = [v.key]) {
  if (!v.limit || unitIndex === null) return;
  const n = Number(text);
  if (!Number.isFinite(n)) return;
  try {
    const limit = evaluate(v.limit, { ...ctx.fieldsRaw, ...raw }).value;
    if (Math.abs(n) > limit + 1e-9) {
      const point = fill(t.pointLabel ?? `point ${r + 1}`, { ...ctx.fieldsRaw, ...raw, n: String(r + 1) });
      const decimals = Math.max(countDecimals(text), countDecimals(String(limit)));
      warnings.push({
        unit: unitIndex,
        table: t.key,
        row: r,
        inputs,
        message: `${scope.serial}: ${fill(t.heading || t.title || t.key, scope)} at ${point}: ${fill(v.label ?? v.key, { ...ctx.fieldsRaw, ...raw })} ${text} is outside ± ${formatNumber(limit, decimals)}`,
      });
    }
  } catch (e) {
    if (!(e instanceof MissingValue)) throw new Error(`Table "${t.key}", limit of "${v.key}": ${e.message}`);
  }
}

function resolveItem(item, fieldsByKey, scope) {
  if (!item) return { label: '', value: '' };
  if (typeof item === 'string') item = { key: item };
  const f = fieldsByKey[item.key];
  return {
    label: item.label ?? f?.printLabel ?? f?.label ?? item.key ?? '',
    value: item.text !== undefined ? fill(item.text, scope) : String(scope[item.key] ?? ''),
  };
}

function resolveBlocks(template, fieldsByKey, scope, tables, fieldsRaw = {}) {
  // A table block disappears together with a table hidden by its own "showIf".
  const hiddenTable = (b) => b.type === 'table' && !tables[b.table] && (template.tables ?? []).some((t) => t.key === b.table);
  return (template.blocks ?? []).filter((b) => shown(b.showIf, fieldsRaw) && !hiddenTable(b)).map((b) => {
    switch (b.type) {
      case 'grid':
      case 'signoff':
        return { ...b, rows: b.rows.map((row) => row.map((item) => resolveItem(item, fieldsByKey, scope))) };
      case 'title':
      case 'heading':
        return { ...b, text: fill(b.text, scope) };
      case 'table':
        if (!tables[b.table]) throw new Error(`Block refers to unknown table "${b.table}"`);
        return { ...b, table: tables[b.table] };
      default:
        return b;
    }
  });
}

// Adds what follows from the entered fields, in place: a ticked checkbox blanks the fields
// it greys out on the form (so they are never printed or used), then each "computed" value
// is worked out in order, e.g. "Adjustable" instead of the range, the span used for the mA
// output, or the unit a variant prints. The form uses the same function for its labels.
export function applyComputed(template, values) {
  for (const f of template.fields ?? []) {
    if (f.type === 'checkbox' && isTicked(values[f.key])) for (const k of f.disables ?? []) values[k] = '';
  }
  for (const c of template.computed ?? []) values[c.key] = computeValue(c, values);
  return values;
}

// Checks what must be present before a PDF is issued.
export function validate(template, input) {
  const errors = [];
  const serials = input.serials ?? [];
  if (serials.length === 0) errors.push('Enter at least one serial number.');
  const dupes = serials.filter((s, i) => serials.indexOf(s) !== i);
  if (dupes.length) errors.push(`Duplicate serial numbers: ${[...new Set(dupes)].join(', ')}`);
  for (const f of template.fields) {
    if (f.required && String(input.fields?.[f.key] ?? '').trim() === '') errors.push(`"${f.label}" is required.`);
  }
  if (input.options?.uuc && !String(input.options.uucOutput ?? '').trim()) {
    errors.push('Enter the output type for the "Details of the UUC output" box, or untick it.');
  }
  return errors;
}

// Builds every page of the certificate. Per-unit templates get one page per serial
// number; batch templates get a single page covering the whole serial range.
export function buildDocument(template, input) {
  const serials = input.serials ?? [];
  if (serials.length === 0) throw new Error('Enter at least one serial number.');
  const fieldsRaw = applyDerivedFields(template, Object.fromEntries(
    template.fields.map((f) => [f.key, String(input.fields?.[f.key] ?? '').trim()]),
  ));
  applyComputed(template, fieldsRaw);
  const fieldsByKey = Object.fromEntries(template.fields.map((f) => [f.key, f]));
  const printFields = Object.fromEntries(template.fields.map((f) => [f.key, printValue(f, fieldsRaw[f.key], template)]));
  for (const c of template.computed ?? []) printFields[c.key] = fieldsRaw[c.key];
  const common = { ...printFields, ...serialInfo(serials) };
  const ctx = { input, fieldsRaw };
  const warnings = [];

  const units = template.pageMode === 'batch' ? [null] : serials.map((_, i) => i);
  const pages = units.map((unitIndex, p) => {
    const scope = {
      ...common,
      serial: unitIndex === null ? common.serialRange : serials[unitIndex],
      pageNo: String(p + 1),
      pageCount: String(units.length),
    };
    const tables = {};
    const byRole = {};
    for (const t of template.tables ?? []) {
      if (!shown(t.showIf, fieldsRaw)) continue;
      tables[t.key] = buildTable(t, ctx, unitIndex, scope, warnings);
      (byRole[t.role ?? 'other'] ??= []).push(tables[t.key]);
    }
    return {
      serial: scope.serial,
      scope,
      tables,
      byRole,
      blocks: resolveBlocks(template, fieldsByKey, scope, tables, fieldsRaw),
    };
  });

  return { pages, warnings, fields: fieldsRaw };
}

// "Customer - Air velocity TC - 3 Nos - 10-06-2026" style name, safe for Windows.
export function outputFileName(template, input, doc) {
  const scope = { ...doc.pages[0].scope, templateName: template.name };
  const name = fill(template.fileName ?? '{customer} - {templateName} - {serialCount} Nos', scope);
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 150) || 'Test certificate';
}
