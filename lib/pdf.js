// Prints HTML to PDF with a headless browser. Preferred: the pinned "Chrome for Testing"
// in the project's browsers\ folder (install with `npm run browser`), which Windows
// Update cannot change. Falls back to the Edge/Chrome installed on the PC.
// Set BROWSER_PATH to force a particular browser.

import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { ROOT } from './paths.js';

// Newest chrome.exe under browsers\chrome\<version>\..., if any.
function bundledChrome() {
  const dir = path.join(ROOT, 'browsers', 'chrome');
  if (!fs.existsSync(dir)) return null;
  const versions = fs.readdirSync(dir).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const v of versions) {
    const exe = path.join(dir, v, 'chrome-win64', 'chrome.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return null;
}

function findBrowser() {
  const local = process.env.LOCALAPPDATA ?? '';
  const candidates = [
    process.env.BROWSER_PATH,
    bundledChrome(),
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    path.join(local, 'Google/Chrome/Application/chrome.exe'),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('No browser for PDF printing found. Run "npm run browser" or set BROWSER_PATH.');
  return found;
}

export const browserPath = findBrowser;

let browserPromise = null;

function getBrowser() {
  browserPromise ??= puppeteer
    .launch({ executablePath: findBrowser(), headless: true, args: ['--no-first-run', '--disable-extensions'] })
    .then((b) => {
      b.on('disconnected', () => (browserPromise = null));
      return b;
    })
    .catch((e) => {
      browserPromise = null;
      throw e;
    });
  return browserPromise;
}

export async function htmlToPdf(html) {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load' });
    return await page.pdf({ printBackground: true, preferCSSPageSize: true });
  } finally {
    await page.close();
  }
}

export async function closeBrowser() {
  const b = await browserPromise?.catch(() => null);
  browserPromise = null;
  await b?.close();
}
