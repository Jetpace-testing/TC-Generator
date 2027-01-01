// Each shipped template is checked against a certificate issued before this app existed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listTemplates, loadTemplate } from '../lib/templates.js';
import { buildDocument, defaultFieldValues, validate } from '../lib/certificate.js';
import { renderCertificate } from '../lib/render.js';

const cellTexts = (table) => table.rows.map((r) => r.cells.filter((c) => !c.skip).map((c) => c.text));

// Tests use the templates as written, never the defaults someone saved from the app.
async function input(id, { fields = {}, serials, readings = [], points } = {}) {
  const t = await loadTemplate(id, { savedDefaults: false });
  const all = { ...defaultFieldValues(t), ...fields };
  const pts = points ?? Object.fromEntries(t.tables.map((tb) => [tb.key, tb.points ?? [{}]]));
  return { t, input: { fields: all, serials, readings, points: pts, options: { letterhead: true, signature: true } } };
}

test('every template renders with its defaults', async () => {
  const list = await listTemplates();
  assert.ok(list.length >= 6);
  for (const { id } of list) {
    const { t, input: inp } = await input(id, { fields: { customer: 'TEST' }, serials: ['S1', 'S2'] });
    const { html, doc } = await renderCertificate(t, inp);
    assert.equal(doc.pages.length, t.pageMode === 'batch' ? 1 : 2, id);
    assert.match(html, /S1/, id);
    assert.doesNotMatch(html, /undefined|\[object Object\]/, id);
  }
});

test('air velocity: matches the Victory Airtech certificate iAF260601 (deviations typed per unit)', async () => {
  const deviations = ['0.1', '0.5', '0.1', '0.3', '-0.1'];
  const { t, input: inp } = await input('jetpace-air-velocity', {
    fields: { customer: 'VICTORY AIRTECH', date: '2026-06-10' },
    serials: ['iAF260601'],
    readings: [{ results: deviations.map((deviation) => ({ deviation })) }],
  });
  const doc = buildDocument(t, inp);
  const rows = cellTexts(doc.pages[0].tables.results);
  assert.deepEqual(rows[0], ['0 - 20 m/s', '0.1m/s  (4.08 mA)', '0m/s  (4 mA)', '0.1', '± 2%']);
  assert.deepEqual(rows.slice(1).map((r) => r.slice(0, 3)), [
    ['5.5m/s  (8.40 mA)', '5m/s  (8 mA)', '0.5'],
    ['10.1m/s  (12.08 mA)', '10m/s  (12 mA)', '0.1'],
    ['15.3m/s  (16.24 mA)', '15m/s  (16 mA)', '0.3'],
    ['19.9m/s  (19.92 mA)', '20m/s  (20 mA)', '-0.1'],
  ]);
  // The Range column is merged over all five rows.
  assert.equal(doc.pages[0].tables.results.rows[0].cells[0].rowspan, 5);
  // 0.5 m/s at 5 m/s is outside ± 2% of 20 m/s (0.4 m/s), so it is flagged.
  assert.equal(doc.warnings.length, 1);
  assert.match(doc.warnings[0].message, /iAF260601.*5 m\/s.*0\.5.*0\.4/);
});

test('RH & T: reference typed once per batch, deviation per unit, device reading calculated', async () => {
  const { t, input: inp } = await input('jetpace-rht', {
    fields: { customer: 'VICTORY AIRTECH', date: '2026-06-10' },
    serials: ['iRHT260601', 'iRHT260602'],
    readings: [{ results: [{ deviation: '0.05' }, { deviation: '-0.06' }] }, { results: [{ deviation: '0.3' }] }],
  });
  inp.points.results = inp.points.results.map((p, i) => ({ ...p, ref: ['24.65', '51.90'][i] }));
  const doc = buildDocument(t, inp);
  assert.deepEqual(cellTexts(doc.pages[0].tables.results), [
    ['Temperature', '24.70 °C  (9.65 mA)', '24.65 °C  (9.63 mA)', '0.05 °C', '± 0.2 °C'],
    ['Humidity', '51.84 %RH  (12.29 mA)', '51.90 %RH  (12.30 mA)', '-0.06 %RH', '± 2 %RH'],
  ]);
  // Unit 2: temperature deviation 0.3 exceeds ± 0.2 and is flagged; humidity deviation not
  // entered, so device reading and deviation print blank (the reference itself is known).
  assert.equal(doc.warnings.length, 1);
  assert.match(doc.warnings[0].message, /iRHT260602.*Temperature.*0\.3.*0\.2/);
  assert.deepEqual(cellTexts(doc.pages[1].tables.results)[1].slice(1, 4), ['', '51.90 %RH  (12.30 mA)', '']);
  // No reference typed: the device reading is not guessed; only the typed deviation prints.
  const noRef = buildDocument(t, { ...inp, points: { results: t.points } });
  assert.deepEqual(cellTexts(noRef.pages[0].tables.results)[0].slice(1, 4), ['', '', '0.05 °C']);
});

test('jumbo display: matches the Mundra Solar certificate iJD0005; stamp follows the letterhead', async () => {
  const { t, input: inp } = await input('jetpace-jumbo-display', {
    fields: { customer: 'MUNDRA SOLAR ENERGY LTD.', date: '2025-03-07', tTol: '0.5', rhTol: '3' },
    serials: ['iJD0005'],
    readings: [{ results: [{ deviation: '-0.37' }, { deviation: '-1.67' }] }],
  });
  inp.points.results = inp.points.results.map((p, i) => ({ ...p, ref: ['32.60', '47.20'][i] }));
  const doc = buildDocument(t, inp);
  assert.deepEqual(cellTexts(doc.pages[0].tables.results), [
    ['Temperature', '32.23 °C', '32.60 °C', '-0.37 °C', '± 0.5 °C'],
    ['Humidity', '45.53 %RH', '47.20 %RH', '-1.67 %RH', '± 3 %RH'],
  ]);
  assert.equal(doc.warnings.length, 0);
  const signoff = doc.pages[0].blocks.find((b) => b.type === 'signoff');
  assert.deepEqual(signoff.rows.map((r) => r[0].label), ['Customer Name', 'Instrument Name', 'Model No']);
  assert.deepEqual(signoff.rows[2].map((c) => c.value), ['iJD-920', '07/03/2025']);

  const withLetterhead = await renderCertificate(t, inp);
  const plainPaper = await renderCertificate(t, { ...inp, options: { letterhead: false } });
  assert.match(withLetterhead.html, /<div class="stamp"><img src="data:image\/png/);
  assert.match(withLetterhead.html, /<img class="lh-header"/);
  assert.doesNotMatch(plainPaper.html, /<div class="stamp"|<img class="lh-header"|<img class="lh-footer"/);
});

test('DP transmitter: matches the Sky Air Control certificate iDP0231', async () => {
  const { t, input: inp } = await input('jetpace-dp', {
    fields: { customer: 'SKY AIR CONTROL PVT.LTD.', date: '2024-02-12', tolPct: '0.15', rangeLo: '0', rangeHi: '100', rangeUnit: 'Pa' },
    serials: ['iDP0231'],
    readings: [{ results: [{ error: '0.02' }, { error: '-0.01' }, { error: '0.03' }] }],
    points: { results: [{ ref: '5' }, { ref: '50' }, { ref: '100' }] },
  });
  const doc = buildDocument(t, inp);
  assert.deepEqual(cellTexts(doc.pages[0].tables.results), [
    ['0-100 Pa', '5.02', '5', '0.02'],
    ['49.99', '50', '-0.01'],
    ['100.03', '100', '0.03'],
  ]);
  assert.equal(doc.warnings.length, 0);
  // The permissible error is a fixed ± 1 Pa, whatever the range: 1 passes, 1.2 is flagged.
  assert.equal(buildDocument(t, { ...inp, readings: [{ results: [{ error: '-1' }] }] }).warnings.length, 0);
  const bad = buildDocument(t, { ...inp, readings: [{ results: [{ error: '1.2' }] }] });
  assert.match(bad.warnings[0].message, /iDP0231.*5 Pa.*1\.2 is outside ± 1/);
});

test('cleanroom display, 3 displays: matches the Red Diamond certificate CD25122901', async () => {
  const { t, input: inp } = await input('jetpace-cleanroom-display', {
    fields: { customer: 'Red Diamond Technologes', date: '2025-12-30' },
    serials: ['CD25122901'],
    readings: [{ th: [{ diff: '-0.03' }, { diff: '-0.04' }], dp: [{ diff: '0' }, { diff: '1' }, { diff: '-1' }] }],
  });
  inp.points.th = inp.points.th.map((p, i) => ({ ...p, ref: ['23.25', '49.32'][i] }));
  inp.options = { letterhead: true, uuc: true, uucOutput: 'RS485, BUZZER' };
  const doc = buildDocument(t, inp);
  const p = doc.pages[0];
  assert.equal(p.scope.rangeText, 'Temp - 0-70°C\nRH - 0-100%\nDP - 0-250Pa');
  assert.deepEqual(cellTexts(p.tables.th), [
    ['Temperature', '23.22°C', '23.25°C', '-0.03°C', '± 0.2 °C'],
    ['Humidity', '49.28%RH', '49.32%RH', '-0.04%RH', '± 2%'],
  ]);
  assert.deepEqual(cellTexts(p.tables.dp), [
    ['Pa (0-250)', '0', '0', '0', '± 1% FS'],
    ['126', '125', '1', '± 1% FS'],
    ['249', '250', '-1', '± 1% FS'],
  ]);
  assert.equal(doc.warnings.length, 0);
  assert.ok(p.blocks.some((b) => b.text === 'TEMPERATURE & HUMIDITY REFERENCE STANDARD USED'));
  const html = (await renderCertificate(t, inp)).html;
  assert.match(html, /<td class="uuc-type">RS485<\/td>[\s\S]*<td class="uuc-type">BUZZER<\/td>/);
});

test('cleanroom display variants: 2 (T+RH), 1 DP, 1 Temp show only their parts', async () => {
  const { t, input: inp } = await input('jetpace-cleanroom-display', { fields: { customer: 'X' }, serials: ['S1'] });
  const doc = (variant) => buildDocument(t, { ...inp, fields: { ...inp.fields, variant } }).pages[0];
  const headings = (p) => p.blocks.filter((b) => b.type === 'heading').map((b) => b.text);

  const two = doc('2');
  assert.equal(two.scope.rangeText, 'Temp - 0-70°C\nRH - 0-100%');
  assert.deepEqual(Object.keys(two.tables), ['th']);
  assert.deepEqual(headings(two), ['TEMPERATURE & HUMIDITY REFERENCE STANDARD USED']);

  const dp = doc('1dp');
  assert.equal(dp.scope.rangeText, 'DP - 0-250Pa');
  assert.deepEqual(Object.keys(dp.tables), ['dp']);
  assert.deepEqual(headings(dp), ['DIFFERENTIAL PRESSURE REFERENCE STANDARD USED']);

  const temp = doc('1t');
  assert.equal(temp.scope.rangeText, 'Temp - 0-70°C');
  assert.deepEqual(headings(temp), ['TEMPERATURE REFERENCE STANDARD USED']);
  assert.deepEqual(cellTexts(temp.tables.th).map((r) => r[0]), ['Temperature']);
});

test('cleanroom display, 1 display DP: unit selectable as Pa or mmWC; other variants stay in Pa', async () => {
  const { t, input: inp } = await input('jetpace-cleanroom-display', {
    fields: { customer: 'X', variant: '1dp', dpUnit: 'mmWC', dpLo: '0', dpHi: '25' },
    serials: ['S1'],
    points: { th: [{}, {}], dp: [{ ref: '0' }, { ref: '12.5' }, { ref: '25' }] },
    readings: [{ dp: [{ diff: '0' }, { diff: '0.1' }, { diff: '-0.1' }] }],
  });
  const mm = buildDocument(t, inp).pages[0];
  assert.equal(mm.scope.rangeText, 'DP - 0-25mmWC');
  assert.deepEqual(cellTexts(mm.tables.dp), [
    ['mmWC (0-25)', '0', '0', '0', '± 1% FS'],
    ['12.6', '12.5', '0.1', '± 1% FS'],
    ['24.9', '25', '-0.1', '± 1% FS'],
  ]);
  // The out-of-tolerance message names the unit that was chosen.
  const bad = buildDocument(t, { ...inp, readings: [{ dp: [{ diff: '1.5' }] }] });
  assert.match(bad.warnings[0].message, /0 mmWC.*1\.5 is outside ± 1/);

  const pa = buildDocument(t, { ...inp, fields: { ...inp.fields, dpUnit: 'Pa' } }).pages[0];
  assert.equal(pa.scope.rangeText, 'DP - 0-25Pa');
  assert.equal(cellTexts(pa.tables.dp)[0][0], 'Pa (0-25)');

  // The 3-display certificate has no unit choice: it prints Pa even if mmWC was left selected.
  const three = buildDocument(t, { ...inp, fields: { ...inp.fields, variant: '3' } }).pages[0];
  assert.equal(three.scope.rangeText.split('\n').at(-1), 'DP - 0-25Pa');
  assert.equal(cellTexts(three.tables.dp)[0][0], 'Pa (0-25)');
});

test('"Details of the UUC output" box: only when ticked, needs an output type, Jetpace only', async () => {
  const { t, input: inp } = await input('jetpace-rtd', { fields: { customer: 'X' }, serials: ['S1'] });
  const off = await renderCertificate(t, inp);
  assert.doesNotMatch(off.html, /<table class="uuc"/);
  const on = await renderCertificate(t, { ...inp, options: { ...inp.options, uuc: true, uucOutput: 'RS485' } });
  assert.match(on.html, /DETAILS OF THE UUC OUTPUT/);
  assert.match(on.html, /<td class="uuc-type">RS485<\/td><td class="uuc-ok">OK/);
  // Independent of the letterhead: plain paper keeps the box but drops the stamp.
  const plain = await renderCertificate(t, { ...inp, options: { letterhead: false, uuc: true, uucOutput: '4-20 mA' } });
  assert.match(plain.html, /<td class="uuc-type">4-20 mA<\/td>/);
  assert.doesNotMatch(plain.html, /<div class="stamp"/);
  // Ticked without an output type is refused before generating.
  assert.match(validate(t, { ...inp, options: { uuc: true, uucOutput: ' ' } }).join(), /output type/);
  assert.equal(validate(t, { ...inp, options: { uuc: true, uucOutput: 'RS485' } }).length, 0);
  // Nextech reports ignore the option.
  const nx = await input('nextech-dp', { serials: ['1'] });
  assert.doesNotMatch((await renderCertificate(nx.t, { ...nx.input, options: { letterhead: true, uuc: true, uucOutput: 'RS485' } })).html, /uuc/);
});

test('every Jetpace certificate carries the stamp with the letterhead', async () => {
  for (const id of ['jetpace-air-velocity', 'jetpace-rht', 'jetpace-rtd']) {
    const { t, input: inp } = await input(id, { fields: { customer: 'X' }, serials: ['S1'] });
    assert.match((await renderCertificate(t, inp)).html, /<div class="stamp"><img src="data:image\/png/, id);
  }
});

test('RH & T: "Adjustable" temperature range prints Adjustable, mA worked out on 0-50 °C', async () => {
  const { t, input: inp } = await input('jetpace-rht', {
    fields: { customer: 'X', tAdjustable: '1', tLo: '0', tHi: '70' },
    serials: ['iRHT1'],
    readings: [{ results: [{ deviation: '0.1' }, { deviation: '0.5' }] }],
  });
  inp.points.results = inp.points.results.map((p, i) => ({ ...p, ref: ['25', '50'][i] }));
  const doc = buildDocument(t, inp);
  const range = doc.pages[0].blocks.find((b) => b.type === 'grid').rows.flat().find((c) => c?.label === 'Range');
  assert.equal(range.value, 'Temp - Adjustable\nRH - 0-100%');
  // 25.1 °C on 0-50 °C: 4 + 16 x 25.1 / 50 = 12.03 mA; 25 °C = 12.00 mA.
  assert.deepEqual(cellTexts(doc.pages[0].tables.results).map((r) => r.slice(1, 3)), [
    ['25.1 °C  (12.03 mA)', '25 °C  (12.00 mA)'],
    ['50.5 %RH  (12.08 mA)', '50 %RH  (12.00 mA)'],
  ]);
  // Unticked: the range and the mA values are back.
  const normal = buildDocument(t, { ...inp, fields: { ...inp.fields, tAdjustable: '' } });
  assert.equal(normal.pages[0].blocks.find((b) => b.type === 'grid').rows.flat().find((c) => c?.label === 'Range').value, 'Temp - 0-70°C\nRH - 0-100%');
  assert.match(cellTexts(normal.pages[0].tables.results)[0][1], /25\.1 °C {2}\(9\.74 mA\)/);
});

test('nextech DP: matches unit 26072201 of the 22-unit report, due date derived', async () => {
  const { t, input: inp } = await input('nextech-dp', {
    fields: { calDate: '2026-07-28', dueDate: '' },
    serials: ['26072201', '26072202'],
    readings: [{ dp: ['0', '1', '-1', '-1', '0'].map((error) => ({ error })) }],
  });
  const doc = buildDocument(t, inp);
  const p = doc.pages[0];
  assert.equal(p.scope.calDate, '28-07-2026');
  assert.equal(p.scope.dueDate, '27-07-2027');
  assert.equal(p.tables.dp.range, '0 to 250 Pa');
  assert.equal(p.tables.dp.permissible, '± 1 Pa');
  assert.deepEqual(cellTexts(p.tables.dp), [['0', '0', '0'], ['50', '51', '1'], ['100', '99', '-1'], ['200', '199', '-1'], ['250', '250', '0']]);
  // Unit 2 has no errors entered: measured and error print blank, never a guess.
  assert.deepEqual(cellTexts(doc.pages[1].tables.dp).map((r) => r.slice(1)), Array(5).fill(['', '']));
  assert.equal(doc.warnings.length, 0);
  // Every DP device: a fixed permissible error of ± 1 Pa, whatever the range.
  const bad = buildDocument(t, { ...inp, readings: [{ dp: [{ error: '1.5' }] }] });
  assert.equal(bad.warnings.length, 1);
  assert.match(bad.warnings[0].message, /26072201.*0 Pa.*1\.5 is outside ± 1/);
});

test('leakage current: matches the Versil Pump certificate iUC261101', async () => {
  const { t, input: inp } = await input('jetpace-leakage-current', {
    fields: { customer: 'VERSIL PUMP LLP', date: '2026-11-23' },
    serials: ['iUC261101'],
    readings: [{ results: ['0.01', '0.2', '-0.1', '0.3', '0.2'].map((deviation) => ({ deviation })) }],
  });
  const doc = buildDocument(t, inp);
  assert.deepEqual(cellTexts(doc.pages[0].tables.results), [
    ['0', '0.01', '0.01'],
    ['50', '50.2', '0.10'],
    ['100', '99.9', '0.05'],
    ['150', '150.3', '0.15'],
    ['200', '200.2', '0.10'],
  ]);
  assert.equal(doc.pages[0].tables.results.headerRows[0][0].label, 'Applied Range\n(0 to 200 mA)');
  assert.equal(doc.warnings.length, 0);
  // 1.2 mA off on a 200 mA span is 0.60 %, beyond the 0.5 % FS accuracy.
  const bad = buildDocument(t, { ...inp, readings: [{ results: [{ deviation: '1.2' }] }] });
  assert.match(bad.warnings[0].message, /iUC261101.*0 mA.*0\.60 is outside ± 0\.5/);
});

test('digital panel indicator: one row per display, as on the 10-display certificates iJD270101 and iJD270102', async () => {
  const row = (tag, ...m) => ({ tag, ...Object.fromEntries(m.map((v, i) => [`m${i + 1}`, v])) });
  const { t, input: inp } = await input('jetpace-digital-panel-indicator', {
    fields: { customer: 'X', date: '2027-01-01' },
    serials: ['iJD270101', 'iJD270102'],
    readings: [
      { displays: [row('', '0', '25', '50', '74.9', '99.9')] },
      { displays: [row('TT-101', '0', '25.1', '49.9', '75.2', '100')] },
    ],
  });
  const doc = buildDocument(t, inp);
  const [one, two] = doc.pages.map((p) => p.tables.displays);
  assert.deepEqual(cellTexts(one)[0], ['1', '', '0', '25', '50', '74.9', '99.9', '-0.10']);
  assert.deepEqual(cellTexts(two)[0], ['1', 'TT-101', '0', '25.1', '49.9', '75.2', '100', '0.20']);
  // Ten displays to enter and print; a row left empty prints only its number.
  assert.equal(t.tables[0].points.length, 10);
  assert.equal(one.rows.length, 10);
  assert.deepEqual(cellTexts(one)[9], ['10', '', '', '', '', '', '', '']);
  assert.equal(one.headerRows[0][2].label, 'Measured reading at Applied Range (mA)');
  assert.deepEqual(one.headerRows[1].map((h) => `${h.label}/${h.sub}`), ['4 mA/Actual 0', '8 mA/Actual 25', '12 mA/Actual 50', '16 mA/Actual 75', '20 mA/Actual 100']);
  assert.equal(doc.warnings.length, 0);

  // The headings follow the input and display ranges.
  const other = buildDocument(t, { ...inp, fields: { ...inp.fields, inLo: '0', inHi: '10', inUnit: 'V', lo: '-50', hi: '150' } });
  assert.deepEqual(other.pages[0].tables.displays.headerRows[1].map((h) => `${h.label}/${h.sub}`), ['0 V/Actual -50', '2.5 V/Actual 0', '5 V/Actual 50', '7.5 V/Actual 100', '10 V/Actual 150']);

  // Second display, one reading beyond ± 0.25 % FS: that reading alone is flagged.
  const at = (...rows) => buildDocument(t, { ...inp, readings: [{ displays: rows }] });
  const bad = at(row('A', '0', '25', '50', '75', '100'), row('B', '0', '25', '49.7', '75.25', '100'));
  assert.equal(bad.warnings.length, 1);
  assert.match(bad.warnings[0].message, /iJD270101.*No\. 2.*12 mA.*-0\.30 is outside ± 0\.25/);
  assert.deepEqual([bad.warnings[0].row, bad.warnings[0].inputs], [1, ['m3']]);
  assert.equal(cellTexts(bad.pages[0].tables.displays)[1][7], '-0.30');
  // A missing reading leaves the maximum error blank rather than judging by the other four.
  assert.deepEqual(cellTexts(at(row('A', '0', '25', '50', '75')).pages[0].tables.displays)[0].slice(6), ['', '']);

  const range = doc.pages[0].blocks.find((b) => b.type === 'grid').rows.flat();
  assert.equal(range.find((c) => c?.label === 'Input').value, '4-20mA');
  assert.equal(range.find((c) => c?.label === 'Range').value, '0-100');
  // Customer name is optional on this certificate.
  assert.deepEqual(validate(t, { ...inp, fields: { ...inp.fields, customer: '' } }), []);
  const { html } = await renderCertificate(t, inp);
  assert.doesNotMatch(html, /<table class="uuc"/);
  assert.doesNotMatch(html, /Error \(%\) =/);
});

test('DP permissible error is a fixed ± 1 Pa on every DP certificate', async () => {
  const cases = [
    ['nextech-dp', 'dp', 'error'],
    ['nextech-3param', 'dp', 'error'],
    ['jetpace-cleanroom-display', 'dp', 'diff'],
    ['jetpace-dp', 'results', 'error'],
  ];
  for (const [id, table, key] of cases) {
    const { t, input: inp } = await input(id, { fields: { customer: 'X' }, serials: ['S1'] });
    const at = (v) => buildDocument(t, { ...inp, readings: [{ [table]: [{ [key]: v }] }] }).warnings.length;
    assert.equal(at('1'), 0, `${id}: 1 Pa passes`);
    assert.equal(at('-1'), 0, `${id}: -1 Pa passes`);
    assert.equal(at('1.1'), 1, `${id}: 1.1 Pa is flagged`);
  }
});

test('nextech T&RH: typed error, measured value calculated with matching decimals (67 + 0.3 = 67.3)', async () => {
  const { t, input: inp } = await input('nextech-trh', {
    serials: ['26081701'],
    readings: [{ temp: [{ error: '0' }], rh: [{ error: '0.3' }] }],
  });
  const doc = buildDocument(t, inp);
  assert.deepEqual(cellTexts(doc.pages[0].tables.rh), [['67', '67.3', '0.3']]);
  assert.deepEqual(cellTexts(doc.pages[0].tables.temp), [['25', '25', '0']]);
});

test('nextech 3-parameter: defaults ±0.2 °C and ±2 %RH; a blank permissible error prints a line to fill by hand', async () => {
  const { t, input: inp } = await input('nextech-3param', { serials: ['26080101'] });
  const doc = buildDocument(t, inp);
  assert.equal(doc.pages[0].tables.temp.permissible, '± 0.2 °C');
  assert.equal(doc.pages[0].tables.rh.permissible, '± 2 %RH');
  assert.equal(doc.pages[0].byRole.accuracy.length, 3);
  const blank = buildDocument(t, { ...inp, fields: { ...inp.fields, tTol: '' } });
  assert.equal(blank.pages[0].tables.temp.permissible, '± ______ °C');
});

test('tolerance defaults are ±0.2 °C and ±2 % on every template that has them', async () => {
  for (const id of ['jetpace-rht', 'nextech-trh', 'nextech-3param']) {
    const t = await loadTemplate(id, { savedDefaults: false });
    const d = defaultFieldValues(t);
    assert.equal(d.tTol, '0.2', id);
    assert.equal(d.rhTol, '2', id);
  }
});

test('RTD batch: one page covering the serial range', async () => {
  const { t, input: inp } = await input('jetpace-rtd', {
    fields: { customer: 'VICTORY AIRTECH' },
    serials: ['iRTDX26061001', 'iRTDX26061002', 'iRTDX26061003'],
  });
  const doc = buildDocument(t, inp);
  assert.equal(doc.pages.length, 1);
  assert.equal(doc.pages[0].scope.quantity, '3 Nos.');
  assert.deepEqual(cellTexts(doc.pages[0].tables.results), [['iRTDX26061001\nto\niRTDX26061003', '0 - 100 °C', '± 0.5 °C']]);
  // The calibration standard is printed as label/value lines.
  const std = doc.pages[0].blocks.find((b) => b.type === 'grid' && b.rows[0][0].label === 'Make');
  assert.deepEqual(std.rows.map((r) => r.map((c) => c.value)), [['Gipitronix Pvt. Ltd.', '1826472'], ['18591', '']]);
});

test('validation: customer and serials are required, duplicates rejected', async () => {
  const { t } = await input('jetpace-air-velocity');
  const errors = validate(t, { fields: { customer: ' ' }, serials: ['A', 'A'] });
  assert.equal(errors.length, 2);
  assert.match(errors.join(), /Duplicate serial numbers: A/);
  assert.match(errors.join(), /Customer name/);
});
