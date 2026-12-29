// The general Jetpace format. A "product profile" holds only the essential details of a
// product (instrument, parameters, calibration standards); expandProfile() turns it into an
// ordinary template that the existing engine (certificate.js, layouts/jetpace.njk) prints.
//
// Profile shape (data/profiles/<id>.json):
// {
//   "name": "Cleanroom Display (3 parameters)",        shown in the certificate type list
//   "instrumentName": "Cleanroom Display", "model": "iCRD-230-DRT",
//   "make": "JETPACE TEST & MEASUREMENT INC.", "accuracy": "0.5% FS",
//   "signal": { "label": "Comm", "value": "RS485" },    optional line beside the accuracy
//   "serials": { "prefix": "CD2512", "start": "01" },
//   "parameters": [{
//     "key": "t", "name": "Temperature", "short": "Temp", "unit": "°C",
//     "lo": 0, "hi": 70,
//     "tol": 0.5, "tolType": "abs" | "pctFS",            permissible error: ± value, or ± % of span
//     "points": ["", ...],                               reference per test point ("" = typed per job)
//     "output": { "lo": 4, "hi": 20, "unit": "mA" }      optional: device and reference also as mA/V
//   }],
//   "errorPctColumn": false,                             add an "Error (% FS)" column
//   "standards": [{ "heading": "...", "rows": [["Device type", "HL-1D"], ...] }],
//   "uuc": "RS485, BUZZER",                              optional UUC output box, ticked by default
//   "approvedBy": "...", "checkedBy": "...", "ambientTemp": "...", "ambientRh": "..."
// }

const LETTERHEAD = {
  dir: 'jetpace', header: 'header.png', footer: 'footer.png', stamp: 'stamp.png',
  headerHeight: '29.6mm', footerHeight: '13mm',
};

const field = (key, label, def, group, extra = {}) => ({ key, label, default: def === undefined ? '' : String(def), group, ...extra });

function pairs(items) {
  const rows = [];
  for (let i = 0; i < items.length; i += 2) rows.push([items[i], items[i + 1] ?? null]);
  return rows;
}

export function expandProfile(profile) {
  const params = profile.parameters ?? [];
  if (params.length === 0) throw new Error(`Product "${profile.name}" has no parameters.`);
  const standards = profile.standards ?? [];
  const hasOutput = params.some((p) => p.output);

  // ---- form fields
  const fields = [
    field('customer', 'Customer name', '', 'Customer', { required: true }),
    field('date', 'Date', 'today', 'Customer', { type: 'date' }),
    field('instrumentName', 'Instrument name', profile.instrumentName, 'Instrument'),
    field('model', 'Model No.', profile.model, 'Instrument'),
    field('make', 'Make', profile.make ?? 'JETPACE TEST & MEASUREMENT INC.', 'Instrument'),
    field('accuracy', 'Sp. accuracy', profile.accuracy, 'Instrument'),
  ];
  if (profile.signal) fields.push(field('signal', profile.signal.label, profile.signal.value, 'Instrument'));
  for (const p of params) {
    const g = p.name;
    fields.push(
      field(`${p.key}_lo`, `${p.name} range from (${p.unit})`, p.lo, g, { type: 'number' }),
      field(`${p.key}_hi`, `${p.name} range to (${p.unit})`, p.hi, g, { type: 'number' }),
      field(`${p.key}_tol`, p.tolType === 'pctFS' ? `${p.name} permissible error (± % of FS)` : `${p.name} permissible error (± ${p.unit})`, p.tol, g, { type: 'number' }),
    );
  }
  fields.push(
    field('ambientTemp', 'Ambient temperature', profile.ambientTemp ?? '28 ± 0.2°C', 'Test conditions'),
    field('ambientRh', 'Relative humidity', profile.ambientRh ?? '39 ± 2%', 'Test conditions'),
  );
  standards.forEach((s, i) => s.rows.forEach(([label, value], j) => {
    fields.push(field(`std${i}_${j}`, `Standard ${i + 1}: ${label}`, value, 'Calibration standards'));
  }));
  fields.push(
    field('approvedBy', 'Approved by', profile.approvedBy ?? 'Purvik Patel', 'Sign-off'),
    field('checkedBy', 'Checked by', profile.checkedBy ?? 'Jugal Patel', 'Sign-off'),
  );

  // ---- "Range" line: one line per parameter, e.g. "Temp - 0-70°C"
  const computed = [{
    key: 'rangeText',
    lines: params.map((p) => ({ text: `${p.short ? `${p.short} - ` : ''}{${p.key}_lo}-{${p.key}_hi}${p.unit}` })),
  }];

  // ---- printed page
  const details = [
    { key: 'serial', label: 'Serial No.' }, { key: 'ambientTemp', label: 'Ambient Temperature' },
    { key: 'model', label: 'Model No.' }, { key: 'ambientRh', label: 'Relative Humidity' },
    { key: 'accuracy', label: 'Sp. Accuracy' }, profile.signal ? { key: 'signal', label: profile.signal.label } : null,
    { key: 'make', label: 'Make' }, { key: 'rangeText', label: 'Range' },
  ];
  const blocks = [
    { type: 'title', text: 'TEST CERTIFICATE OF {instrumentName}' },
    { type: 'grid', rows: pairs(details) },
  ];
  standards.forEach((s, i) => {
    blocks.push(
      { type: 'heading', text: s.heading ?? 'CALIBRATION STANDARD USED' },
      { type: 'grid', rows: pairs(s.rows.map(([label], j) => ({ key: `std${i}_${j}`, label }))) },
    );
  });
  blocks.push(
    { type: 'table', table: 'results' },
    { type: 'signoff', rows: [
      [{ key: 'customer', label: 'Customer name' }, { key: 'approvedBy', label: 'Approved by' }],
      [{ key: 'instrumentName', label: 'Instrument name' }, { key: 'checkedBy', label: 'Checked by' }],
      [{ key: 'model', label: 'Model No' }, { key: 'date', label: 'Date' }],
    ] },
  );

  // ---- one results table: a row per test point, grouped by parameter
  const points = params.flatMap((p) => (p.points ?? ['']).map((ref) => ({
    param: p.name,
    unit: p.unit,
    lo: `{${p.key}_lo}`,
    hi: `{${p.key}_hi}`,
    tol: `{${p.key}_tol}`,
    tolMode: p.tolType === 'pctFS' ? '0' : '1',
    tolText: p.tolType === 'pctFS' ? `{${p.key}_tol}% FS` : `{${p.key}_tol} ${p.unit}`,
    outLo: p.output ? String(p.output.lo) : '',
    outHi: p.output ? String(p.output.hi) : '',
    outUnit: p.output?.unit ?? '',
    ref: String(ref),
  })));
  const hidden = ['param', 'unit', 'lo', 'hi', 'tol', 'tolMode', 'tolText', 'outLo', 'outHi', 'outUnit']
    .map((key) => ({ key, source: 'point', hidden: true }));
  const values = [
    ...hidden,
    { key: 'ref', label: 'Reference', source: 'point' },
    // Permissible error in the parameter's own unit: a fixed ± value, or % of the span.
    { key: 'tolAbs', source: 'calc', expr: 'tolMode * tol + (1 - tolMode) * tol / 100 * (hi - lo)', decimals: 4, trim: true },
    { key: 'deviation', label: 'Deviation ({unit})', source: 'unit', limit: 'tolAbs' },
    { key: 'dev', source: 'calc', expr: 'ref + deviation' },
    { key: 'devOut', source: 'calc', expr: 'outLo + (outHi - outLo) * (dev - lo) / (hi - lo)', decimals: 2 },
    { key: 'refOut', source: 'calc', expr: 'outLo + (outHi - outLo) * (ref - lo) / (hi - lo)', decimals: 2 },
    { key: 'errPct', source: 'calc', expr: 'abs(deviation) / (hi - lo) * 100', decimals: 2 },
  ];
  const columns = [
    { label: 'Parameter', show: '{param}', merge: true },
    { label: 'Range', show: '{lo}-{hi} {unit}', merge: true },
    { label: hasOutput ? 'Device (Output)' : 'Device', show: '{dev} {unit}  ({devOut} {outUnit})', else: '{dev} {unit}' },
    { label: 'Reference', show: '{ref} {unit}  ({refOut} {outUnit})', else: '{ref} {unit}' },
    { label: 'Deviation', show: '{deviation} {unit}' },
  ];
  if (profile.errorPctColumn) columns.push({ label: 'Error\n(% FS)', show: '{errPct}' });
  columns.push({ label: 'Permissible\nError (±)', show: '± {tolText}' });

  return {
    id: profile.id,
    name: profile.name,
    family: 'Products',
    layout: 'jetpace',
    pageMode: 'perUnit',
    compact: params.length >= 3 || standards.length >= 2,
    dateFormat: 'DD/MM/YYYY',
    fileName: `{customer} - ${profile.instrumentName} TC - {quantity} - {date}`,
    letterhead: LETTERHEAD,
    page: { top: '42mm', bottom: '20mm', left: '15mm', right: '15mm' },
    serials: { prefix: profile.serials?.prefix ?? '', start: profile.serials?.start ?? '01', count: 1 },
    uuc: profile.uuc ? { on: true, output: profile.uuc } : undefined,
    fields,
    computed,
    blocks,
    tables: [{
      key: 'results',
      role: 'results',
      title: 'Calibration points',
      caption: 'Calibration Result',
      pointLabel: '{param} {ref}',
      fixedPoints: true,
      values,
      points,
      columns,
    }],
  };
}
