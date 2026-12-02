/**
 * Security-headers test: builds the site, serves it with the Firebase Hosting headers and checks
 * that the pages and the PDF-to-picture conversion work with NO Content Security Policy errors.
 *
 *   npm run test:csp
 */
import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { chromium } from 'playwright-core';
import { serveDist } from './serve-dist.mjs';

const PORT = 3098;
const URL = `http://localhost:${PORT}`;
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';

function minimalPdf() {
  const content = 'BT /F1 24 Tf 72 700 Td (CSP test) Tj ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
  ];
  let out = '%PDF-1.7\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  return out + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
}

async function main() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('VITE_')) delete env[k];
  // Blank every setting explicitly: Vite gives these priority over .env.local, so the tests
  // never touch a real Firebase project or Power Automate flow, even on a configured PC
  for (const line of readFileSync('.env.example', 'utf8').split(/\r?\n/)) {
    const m = /^(VITE_[A-Z0-9_]+)=/.exec(line);
    if (m) env[m[1]] = '';
  }
  const build = spawnSync('npx', ['vite', 'build', '--mode', 'e2e'], { env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (build.status !== 0) throw new Error('build failed');

  const server = await serveDist(PORT);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const violations = [];
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
  });
  page.on('pageerror', (e) => violations.push('page error: ' + e.message));

  const pdf = path.join(mkdtempSync(path.join(tmpdir(), 'csp-')), 'doc.pdf');
  writeFileSync(pdf, minimalPdf(), 'latin1');

  let ok = true;
  try {
    const res = await page.goto(URL);
    const csp = res.headers()['content-security-policy'] || '';
    if (!csp.includes("script-src 'self'")) throw new Error('CSP header missing');
    await page.waitForSelector('text=Hazard');
    await page.goto(URL + '/hazard');
    await page.locator('text=Anonymous').first().click();
    await page.locator('input[type=file][accept*="pdf"]').setInputFiles(pdf);
    await page.waitForSelector('text=1 / 5 files', { timeout: 20000 });
    await page.goto(URL + '/admin');
    await page.waitForSelector('input[type=password]');
    console.log('  ✔ pages load and a PDF converts to a picture under the Content Security Policy');
  } catch (e) {
    ok = false;
    console.log('  ✘', e.message);
  }
  if (violations.length) {
    ok = false;
    console.log('  ✘ Content Security Policy problems:\n    ' + violations.join('\n    '));
  } else console.log('  ✔ no Content Security Policy violations');

  await browser.close();
  server.close();
  process.exitCode = ok ? 0 : 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
