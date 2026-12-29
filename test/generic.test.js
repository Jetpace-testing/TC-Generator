// The general format: sample product profiles must reproduce the user's own certificates.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../lib/paths.js';
import { expandProfile } from '../lib/generic.js';
import { buildDocument, defaultFieldValues } from '../lib/certificate.js';
import { renderCertificate } from '../lib/render.js';

const PROFILES = path.join(ROOT, 'data', 'profiles');
const cellTexts = (table) => table.rows.map((r) => r.cells.filter((c) => !c.skip).map((c) => c.text));

function job(id, { fields = {}, serials, refs = [], deviations = [] }) {
  const profile = JSON.parse(fs.readFileSync(path.join(PROFILES, `${id}.json`), 'utf8'));
  const t = expandProfile({ ...profile, id });
  const points = t.tables[0].points.map((p, i) => (refs[i] === undefined ? p : { ...p, ref: refs[i] }));
  return {
    t,
    input: {
      fields: { ...defaultFieldValues(t), ...fields },
      serials,
      points: { results: points },
      readings: [{ results: deviations.map((deviation) => ({ deviation })) }],
      options: { letterhead: true, uuc: Boolean(t.uuc), uucOutput: t.uuc?.output ?? '' },
    },
  };
}

test('general format: Cleanroom Display reproduces CD25122901', async () => {
  const { t, input } = job('cleanroom-display-3', {
    fields: { customer: 'Red Diamond Technologes', date: '2025-12-30' },
    serials: ['CD25122901'],
    refs: ['23.25', '49.32'],
    deviations: ['-0.03', '-0.04', '0', '1', '-1'],
  });
  const doc = buildDocument(t, input);
  const p = doc.pages[0];
  assert.equal(p.scope.rangeText, 'Temp - 0-70°C\nRH - 0-100%RH\nDP - 0-250Pa');
  assert.deepEqual(cellTexts(p.tables.results), [
    ['Temperature', '0-70 °C', '23.22 °C', '23.25 °C', '-0.03 °C', '± 0.5 °C'],
    ['Humidity', '0-100 %RH', '49.28 %RH', '49.32 %RH', '-0.04 %RH', '± 2 %RH'],
    ['Differential Pressure', '0-250 Pa', '0 Pa', '0 Pa', '0 Pa', '± 1 Pa'],
    ['126 Pa', '125 Pa', '1 Pa', '± 1 Pa'],
    ['249 Pa', '250 Pa', '-1 Pa', '± 1 Pa'],
  ]);
  assert.equal(doc.warnings.length, 0);
  assert.equal(buildDocument(t, { ...input, readings: [{ results: [{}, {}, { deviation: '1.5' }] }] }).warnings.length, 1);
  assert.match((await renderCertificate(t, input)).html, /<td class="uuc-type">BUZZER<\/td>/);
});

test('general format: RH & T reproduces iRHT260601, with mA', () => {
  const { t, input } = job('rht-320', {
    fields: { customer: 'VICTORY AIRTECH', date: '2026-06-10' },
    serials: ['iRHT260601'],
    refs: ['24.65', '51.90'],
    deviations: ['0.05', '-0.06'],
  });
  const doc = buildDocument(t, input);
  assert.deepEqual(cellTexts(doc.pages[0].tables.results).map((r) => r.slice(2, 5)), [
    ['24.70 °C  (9.65 mA)', '24.65 °C  (9.63 mA)', '0.05 °C'],
    ['51.84 %RH  (12.29 mA)', '51.90 %RH  (12.30 mA)', '-0.06 %RH'],
  ]);
  assert.equal(doc.warnings.length, 0);
});

test('general format: Leakage Current reproduces iUC261101, permissible error as % FS', () => {
  const { t, input } = job('leakage-current-700l', {
    fields: { customer: 'VERSIL PUMP LLP', date: '2026-11-23' },
    serials: ['iUC261101'],
    deviations: ['0.01', '0.2', '-0.1', '0.3', '0.2'],
  });
  const doc = buildDocument(t, input);
  // Device | Reference | Deviation | Error (% FS) | Permissible error
  assert.deepEqual(cellTexts(doc.pages[0].tables.results).map((r) => r.slice(-5)), [
    ['0.01 mA', '0 mA', '0.01 mA', '0.01', '± 0.5% FS'],
    ['50.2 mA', '50 mA', '0.2 mA', '0.10', '± 0.5% FS'],
    ['99.9 mA', '100 mA', '-0.1 mA', '0.05', '± 0.5% FS'],
    ['150.3 mA', '150 mA', '0.3 mA', '0.15', '± 0.5% FS'],
    ['200.2 mA', '200 mA', '0.2 mA', '0.10', '± 0.5% FS'],
  ]);
  // 0.5 % of 200 mA = 1 mA: 1.2 mA off is flagged.
  assert.equal(buildDocument(t, { ...input, readings: [{ results: [{ deviation: '1.2' }] }] }).warnings.length, 1);
});
