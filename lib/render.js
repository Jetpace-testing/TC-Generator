// Renders a built certificate to HTML with the template's layout (layouts/<name>.njk).
// The same HTML is used for the on-screen preview and for the PDF.

import path from 'node:path';
import nunjucks from 'nunjucks';
import { ROOT } from './paths.js';
import { buildDocument } from './certificate.js';
import { letterheadImages } from './templates.js';

const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(ROOT, 'layouts'), { noCache: true }), {
  autoescape: true,
  throwOnUndefined: false,
});

// Escapes first, then turns line breaks into <br>.
env.addFilter('nl2br', (s) =>
  new nunjucks.runtime.SafeString(nunjucks.lib.escape(String(s ?? '')).replace(/\r?\n/g, '<br>')),
);

export async function renderCertificate(template, input) {
  const doc = buildDocument(template, input);
  const options = {
    letterhead: Boolean(input.options?.letterhead),
    signature: Boolean(input.options?.signature),
    uuc: Boolean(input.options?.uuc),
    uucOutput: String(input.options?.uucOutput ?? '').trim(),
  };
  // "RS485, BUZZER" (or one per line) gives one "OK" row each.
  options.uucLines = options.uucOutput.split(/[,\n]+/).map((s) => s.trim()).filter(Boolean);
  const lh = await letterheadImages(template, options);
  const html = env.render(`${template.layout}.njk`, { t: template, doc, lh, options, page: template.page ?? {} });
  return { html, doc };
}
