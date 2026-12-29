import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, MissingValue } from '../lib/expr.js';
import { addToDate, formatDate, formatNumber, serialRange, parseSerialList } from '../lib/format.js';
import { fill } from '../lib/certificate.js';

test('formulas: precedence, parentheses, unary minus, functions', () => {
  assert.equal(evaluate('4 + 16 * (dev - lo) / (hi - lo)', { dev: '0.1', lo: '0', hi: '20' }).value, 4.08);
  assert.equal(evaluate('-a - -b', { a: 1, b: 3 }).value, 2);
  assert.equal(evaluate('abs(x) + max(1, 2, 3)', { x: -2 }).value, 5);
  assert.deepEqual([...evaluate('a * b + a', { a: 1, b: 2 }).used].sort(), ['a', 'b']);
});

test('formulas: blank or non-numeric inputs are missing, bad syntax is an error', () => {
  assert.throws(() => evaluate('a - b', { a: '1', b: '' }), MissingValue);
  assert.throws(() => evaluate('a - b', { a: '1', b: 'x' }), MissingValue);
  assert.throws(() => evaluate('a -', { a: 1 }), SyntaxError);
  assert.throws(() => evaluate('process.exit(1)', {}), SyntaxError);
  assert.throws(() => evaluate('require(1)', {}), SyntaxError);
});

test('numbers never print as negative zero', () => {
  assert.equal(formatNumber(-0.0001, 1), '0.0');
  assert.equal(formatNumber(67.3 - 67, 1), '0.3');
  assert.equal(formatNumber(-1, 0), '-1');
});

test('dates: formats and the one-year-minus-a-day due date', () => {
  assert.equal(formatDate('2026-06-10', 'DD/MM/YYYY'), '10/06/2026');
  assert.equal(formatDate('2026-09-14', 'DD-Mon-YY'), '14-Sep-26');
  assert.equal(addToDate('2026-07-28', { years: 1, days: -1 }), '2027-07-27');
  assert.equal(addToDate('2026-03-01', { years: 1, days: -1 }), '2027-02-28');
  assert.equal(addToDate('2028-02-29', { years: 1 }), '2029-02-28');
  assert.equal(addToDate('', { years: 1 }), '');
});

test('serial numbers keep the zero padding of the start number', () => {
  assert.deepEqual(serialRange('iAF2606', '01', 3), ['iAF260601', 'iAF260602', 'iAF260603']);
  assert.deepEqual(serialRange('260722', '09', 2), ['26072209', '26072210']);
  assert.deepEqual(serialRange('X', '099', 2), ['X099', 'X100']);
  assert.throws(() => serialRange('X', 'A1', 2));
  assert.deepEqual(parseSerialList(' a1 \n\n a2, a3\r\n'), ['a1', 'a2', 'a3']);
});

test('placeholders: fallback, and strict keys blank the whole cell', () => {
  assert.equal(fill('± {tol|______} °C', { tol: '' }), '± ______ °C');
  assert.equal(fill('{dev} m/s ({mA} mA)', { dev: '0.1', mA: '4.08' }, new Set(['dev'])), '0.1 m/s (4.08 mA)');
  assert.equal(fill('{dev} m/s ({mA} mA)', { dev: '', mA: '' }, new Set(['dev', 'mA'])), '');
  assert.equal(fill('{missing}', {}), '');
});
