// Tiny arithmetic evaluator for the formulas in template.json files.
// Supports numbers, variables, + - * /, parentheses and abs/min/max/maxabs.
// It is deliberately not eval(): a template file is data and a formula can only do arithmetic.
// Shared by the server and the browser.

export class MissingValue extends Error {}

const TOKEN = /\s*(\d+(?:\.\d+)?|\.\d+|[A-Za-z_][A-Za-z0-9_]*|[-+*/(),])/y;
// maxabs: the value furthest from zero, keeping its sign (the first one on a tie),
// e.g. the largest error of a display: maxabs(0, -0.1, 0.05) is -0.1.
const maxabs = (...v) => v.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
const FUNCTIONS = { abs: Math.abs, min: Math.min, max: Math.max, maxabs };

function tokenize(src) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    if (/^\s*$/.test(src.slice(TOKEN.lastIndex))) break;
    const m = TOKEN.exec(src);
    if (!m) throw new SyntaxError(`Bad formula "${src}" at position ${TOKEN.lastIndex}`);
    tokens.push(m[1]);
  }
  return tokens;
}

// Evaluates `src` with variables from `vars`. Returns { value, used } where `used`
// lists the variable names the formula read. Throws MissingValue if a variable is
// blank or not a number, so callers can leave the result blank instead of guessing.
export function evaluate(src, vars) {
  const tokens = tokenize(String(src));
  const used = new Set();
  let i = 0;
  const peek = () => tokens[i];
  const next = () => tokens[i++];
  const expect = (t) => {
    if (next() !== t) throw new SyntaxError(`Expected "${t}" in formula "${src}"`);
  };

  function expr() {
    let v = term();
    while (peek() === '+' || peek() === '-') v = next() === '+' ? v + term() : v - term();
    return v;
  }
  function term() {
    let v = factor();
    while (peek() === '*' || peek() === '/') v = next() === '*' ? v * factor() : v / factor();
    return v;
  }
  function factor() {
    const t = next();
    if (t === undefined) throw new SyntaxError(`Unexpected end of formula "${src}"`);
    if (t === '-') return -factor();
    if (t === '+') return factor();
    if (t === '(') {
      const v = expr();
      expect(')');
      return v;
    }
    if (/^[\d.]/.test(t)) return Number(t);
    if (/^[A-Za-z_]/.test(t)) {
      if (peek() === '(') {
        const fn = FUNCTIONS[t];
        if (!fn) throw new SyntaxError(`Unknown function "${t}" in formula "${src}"`);
        next();
        const args = [expr()];
        while (peek() === ',') {
          next();
          args.push(expr());
        }
        expect(')');
        return fn(...args);
      }
      used.add(t);
      const raw = vars[t];
      if (raw === undefined || raw === null || String(raw).trim() === '') throw new MissingValue(t);
      const n = Number(String(raw).trim());
      if (!Number.isFinite(n)) throw new MissingValue(t);
      return n;
    }
    throw new SyntaxError(`Unexpected "${t}" in formula "${src}"`);
  }

  const value = expr();
  if (i < tokens.length) throw new SyntaxError(`Unexpected "${tokens[i]}" in formula "${src}"`);
  return { value, used };
}
