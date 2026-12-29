// Number, date and serial-number helpers. Shared by the server and the browser.

// Number of decimal places written in a value as typed, e.g. "67.30" -> 2.
export function countDecimals(raw) {
  const m = /^\s*[-+]?\d*\.(\d+)\s*$/.exec(String(raw ?? ''));
  return m ? m[1].length : 0;
}

export function formatNumber(n, decimals) {
  if (!Number.isFinite(n)) return '';
  const s = n.toFixed(decimals);
  // Avoid printing "-0" or "-0.00".
  return Number(s) === 0 ? s.replace('-', '') : s;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Parses "YYYY-MM-DD" (what <input type="date"> produces) without timezone shifts.
export function parseIsoDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

export function toIsoDate({ y, m, d }) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// Formats an ISO date with tokens DD, MM, Mon, YYYY, YY. Unparseable input is returned as-is.
export function formatDate(iso, fmt = 'DD/MM/YYYY') {
  const p = parseIsoDate(iso);
  if (!p) return String(iso ?? '');
  const pad = (n) => String(n).padStart(2, '0');
  return fmt.replace(/YYYY|YY|Mon|MM|DD/g, (t) => ({
    YYYY: String(p.y),
    YY: String(p.y).slice(-2),
    Mon: MONTHS[p.m - 1],
    MM: pad(p.m),
    DD: pad(p.d),
  })[t]);
}

// Adds years and days to an ISO date, e.g. the calibration due date is
// addToDate(calDate, { years: 1, days: -1 }). 29 Feb + 1 year becomes 28 Feb.
export function addToDate(iso, { years = 0, days = 0 } = {}) {
  const p = parseIsoDate(iso);
  if (!p) return '';
  const y = p.y + years;
  const lastDay = new Date(Date.UTC(y, p.m, 0)).getUTCDate();
  const t = Date.UTC(y, p.m - 1, Math.min(p.d, lastDay)) + days * 86400000;
  const r = new Date(t);
  return toIsoDate({ y: r.getUTCFullYear(), m: r.getUTCMonth() + 1, d: r.getUTCDate() });
}

export function todayIso() {
  const d = new Date();
  return toIsoDate({ y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() });
}

// Builds a run of serial numbers: prefix "iAF2606", start "01", count 3 ->
// iAF260601, iAF260602, iAF260603. The width of `start` sets the zero padding.
export function serialRange(prefix, start, count) {
  const s = String(start ?? '').trim();
  if (!/^\d+$/.test(s)) throw new Error('Start number must be digits only, e.g. 01');
  const n = Number(count);
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new Error('Quantity must be between 1 and 1000');
  const first = Number(s);
  return Array.from({ length: n }, (_, i) => `${prefix ?? ''}${String(first + i).padStart(s.length, '0')}`);
}

export function parseSerialList(text) {
  return String(text ?? '')
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
