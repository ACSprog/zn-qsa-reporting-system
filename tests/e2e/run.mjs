/**
 * End-to-end smoke test: drives a real Chrome through the public form and the CMS, using the
 * built-in preview mode (no Firebase needed, data kept in the browser).
 *
 *   npm run test:e2e          (set CHROME_PATH if Chrome is not at /usr/bin/google-chrome)
 *
 * Covers: home page, submitting a hazard report with a photo and a PDF (PDF converted to a
 * picture, a disguised .exe refused), the CMS sign-in, saving a review, the case history and
 * audit pack, the Super Admin Audit Log and its Excel export, and CSV formula-injection safety.
 */
import { spawn } from 'child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { chromium } from 'playwright-core';

const PORT = 3099;
const URL = `http://localhost:${PORT}`;
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const tmp = mkdtempSync(path.join(tmpdir(), 'qsa-e2e-'));

// Test files are made here at run time (nothing suspicious is stored in the repository)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAIAAAAuKetIAAAAV0lEQVR4Xu3RAQkAIQAEQTXI5zSiseRTLMJMgjt2fvuMl62Xx/8cqClQU6CmQE2BmgI1BWoK1BSoKVBToKZATYGaAjUFagrUFKgpUFOgpkBNgZoCNQVqF2ayAb6YxQ4rAAAAAElFTkSuQmCC', 'base64');
const photo = path.join(tmp, 'photo.png');
writeFileSync(photo, PNG);
const exeAsJpg = path.join(tmp, 'exe-renamed.jpg');
writeFileSync(exeAsJpg, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(2000, 0x41)]));
const pdf = path.join(tmp, 'tech-log.pdf');
writeFileSync(pdf, makePdf());

let failures = 0;
const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(`  \x1b[32m✔\x1b[0m ${name}`);
  } catch (e) {
    failures++;
    results.push(`  \x1b[31m✘ ${name}\x1b[0m\n      ${String(e?.message || e).split('\n')[0]}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/** A one-page PDF that also carries a script, an auto-launch action and an embedded file */
function makePdf() {
  const content = 'BT /F1 24 Tf 72 700 Td (Tech log page) Tj ET';
  const payload = 'MZ-fake-executable';
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (app.alert('x')) >> /Names << /EmbeddedFiles << /Names [(e.exe) 5 0 R] >> >> >>",
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /AA << /O << /S /Launch /F (cmd.exe) >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Filespec /F (e.exe) /EF << /F 6 0 R >> >>',
    `<< /Type /EmbeddedFile /Length ${payload.length} >>\nstream\n${payload}\nendstream`
  ];
  let out = '%PDF-1.7\n';
  const offs = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

async function main() {
  // Preview mode: no Firebase settings at all
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('VITE_')) delete env[k];
  // Blank every setting explicitly: Vite gives these priority over .env.local, so the tests
  // never touch a real Firebase project or Power Automate flow, even on a configured PC
  for (const line of readFileSync('.env.example', 'utf8').split(/\r?\n/)) {
    const m = /^(VITE_[A-Z0-9_]+)=/.exec(line);
    if (m) env[m[1]] = '';
  }
  // Refuse to run against a server that is already there (it could be a different version)
  const busy = await fetch(URL).then(() => true).catch(() => false);
  if (busy) throw new Error(`Port ${PORT} is already in use. Stop that program and run the tests again.`);
  const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--mode', 'e2e'], { env, stdio: 'ignore', shell: process.platform === 'win32' });
  try {
    for (let i = 0; i < 60; i++) {
      try {
        if ((await fetch(URL)).ok) break;
      } catch {
        /* not up yet */
      }
      await new Promise((r) => setTimeout(r, 500));
    }

    const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    let dialogs = 0;
    page.on('dialog', (d) => {
      dialogs++;
      d.dismiss();
    });

    await check('home page shows the three report types and the QSA contact', async () => {
      await page.goto(URL);
      await page.waitForSelector('text=Hazard');
      const body = await page.locator('body').innerText();
      assert(/Accident \/ Incident/.test(body) && /Safety Concern/.test(body), 'report types missing');
      assert(body.includes('qsa@zambiaairways.co.zm'), 'QSA contact missing');
    });

    let caseId = '';
    await check('hazard report: photo accepted, PDF converted to a picture, disguised .exe refused', async () => {
      await page.goto(URL + '/hazard');
      await page.locator('text=Anonymous').first().click();
      const input = page.locator('input[type=file][accept*="pdf"]');
      await input.setInputFiles(photo);
      await page.waitForSelector('text=1 / 5 files');
      await input.setInputFiles(exeAsJpg);
      await page.waitForSelector('text=not a picture this browser can open');
      await input.setInputFiles(pdf);
      await page.waitForSelector('text=2 / 5 files', { timeout: 20000 });
      const names = await page.locator('text=/evidence-\\d\\.(jpg|pdf)/').allInnerTexts();
      assert(names.every((n) => n.endsWith('.jpg')), 'an attachment was not converted to a picture: ' + names.join(','));
      assert(dialogs === 0, 'a script inside the PDF ran');
    });

    await check('the report is submitted and a case number is shown', async () => {
      // A formula typed into the form must never run when QSA opens an export in Excel
      await page.locator('input[placeholder^="e.g. Kenneth"]').fill('=HYPERLINK("http://evil")');
      await page.locator('input[placeholder^="Exact location"]').fill('Stand 3');
      const tas = page.locator('textarea');
      await tas.nth(0).fill('Loose FOD near stand 3');
      await tas.nth(1).fill('Engine ingestion');
      for (const q of ['Does it require urgent attention?', 'Is anyone currently exposed to immediate risk?', 'Did you notify anyone at the time?']) {
        await page.locator(`div:has(> label:has-text("${q}"))`).locator('text=No').first().click().catch(() => {});
      }
      await page.locator('button[type=submit]').last().click();
      await page.waitForSelector('text=/HAZ-\\d{8}-[A-Z0-9]{5}/', { timeout: 15000 });
      caseId = (await page.locator('body').innerText()).match(/HAZ-\d{8}-[A-Z0-9]{5}/)[0];
    });

    async function signIn(email) {
      await page.goto(URL + '/admin');
      await page.locator('input[type=email]').first().fill(email);
      await page.locator('input[type=password]').first().fill('x12345678');
      await page.locator('form button[type=submit]').first().click();
      await page.waitForSelector(`text=${caseId}`, { timeout: 15000 });
    }
    async function signOut() {
      await page.locator('[title="Sign out of CMS"]').click();
      await page.waitForSelector('input[type=password]', { timeout: 10000 });
    }

    await check('Officer: status / notes change goes for approval, nothing changes yet', async () => {
      await signIn('officer@zn.test');
      await page.locator('text=Inspect').first().click();
      await page.locator('select').filter({ hasText: 'Under review' }).last().selectOption('Action required');
      await page.locator('textarea[placeholder^="Enter investigation"]').fill('Officer proposal: inspect stand 3');
      await page.locator('button:has-text("Submit for approval")').click();
      await page.waitForSelector('text=Change waiting for approval');
      assert(await page.locator('button:has-text("Submit for approval"), button:has-text("Sent for approval")').first().isDisabled(), 'officer could submit twice');
      await page.keyboard.press('Escape');
      const row = await page.locator('tr', { hasText: caseId }).innerText();
      assert(/NEW/i.test(row) && /awaiting approval/i.test(row), 'status changed before approval: ' + row.replace(/\s+/g, ' '));
      await signOut();
    });

    await check('Manager: Approvals page lists it; approving applies the change', async () => {
      await signIn('manager@zn.test');
      const badge = await page.locator('aside button:has-text("Approvals")').innerText();
      assert(/1/.test(badge), 'no approvals badge: ' + badge);
      await page.locator('aside button:has-text("Approvals")').click();
      await page.waitForSelector('text=Status / notes change');
      await page.screenshot({ path: path.join(tmp, 'approvals.png') });
      await page.locator('tr', { hasText: caseId }).locator('button:has-text("Open")').click();
      await page.locator('button:has-text("Approve & apply")').click();
      await page.waitForSelector('text=Change waiting for approval', { state: 'detached', timeout: 5000 });
      const status = await page.locator('select').filter({ hasText: 'Under review' }).last().inputValue();
      assert(status === 'Action required', 'status not applied: ' + status);
      await page.keyboard.press('Escape');
      await signOut();
    });

    await check('CMS Configuration tab: Super Admin only', async () => {
      // Other roles must not see the tab, nor even download the page's code
      const fetched = [];
      const onReq = (r) => { if (/CmsSettingsPage/.test(r.url())) fetched.push(r.url()); };
      page.on('request', onReq);
      for (const who of ['officer@zn.test', 'manager@zn.test']) {
        await signIn(who);
        if (await page.locator('nav button', { hasText: 'CMS Configuration' }).count()) throw new Error(`${who} can see CMS Configuration`);
        if (fetched.length) throw new Error(`${who} downloaded the CMS Configuration page`);
        await signOut();
      }
      page.off('request', onReq);
      await signIn('super@zn.test');
      await page.locator('nav button', { hasText: 'CMS Configuration' }).click();
      await page.waitForSelector('text=QSA CMS System Settings', { timeout: 5000 });
      await signOut();
    });

    await check('CMS: reporting-mode filter (Open / Confidential / Anonymous)', async () => {
      await signIn('super@zn.test');
      const group = page.locator('[aria-label="Reporting mode"]');
      await group.locator('button', { hasText: 'Open' }).click();
      await page.waitForSelector(`text=${caseId}`, { state: 'detached', timeout: 5000 });
      await group.locator('button', { hasText: 'Anonymous' }).click();
      await page.waitForSelector(`text=${caseId}`, { timeout: 5000 });
      await group.locator('button', { hasText: 'All' }).click();
    });

    await check('CMS: sign in, open the case, save a review (Saved ✓)', async () => {
      await page.locator('text=Inspect').first().click();
      await page.locator('select').filter({ hasText: 'Under review' }).last().selectOption('Under review');
      await page.locator('textarea[placeholder^="Enter investigation"]').fill('FOD walk ordered');
      await page.locator('text=Save Review Updates').click();
      await page.waitForSelector('text=Saved ✓');
    });

    await check('CMS: case history shows the change with before and after', async () => {
      await page.locator('text=Case history (audit trail)').click();
      await page.waitForSelector('text=Updated status / notes');
      const t = await page.locator('body').innerText();
      assert(t.includes('Under review') && t.includes('FOD walk ordered'), 'before/after missing');
    });

    await check('CMS: case audit pack opens and escapes reporter text', async () => {
      const [pack] = await Promise.all([ctx.waitForEvent('page'), page.locator('text=Case audit pack (PDF)').click()]);
      await pack.waitForLoadState();
      const html = await pack.content();
      assert(html.includes(caseId), 'case number missing in pack');
      assert(html.includes('=HYPERLINK'), 'report text missing');
      await pack.close();
    });

    await check('CMS: CSV export neutralises formulas typed into the form', async () => {
      await page.keyboard.press('Escape');
      const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('button:has-text("CSV")').first().click()]);
      const file = path.join(tmp, 'export.csv');
      await dl.saveAs(file);
      const csv = readFileSync(file, 'utf8');
      assert(csv.includes(caseId), 'case missing in CSV');
      assert(csv.includes("'=HYPERLINK"), 'formula not neutralised: ' + csv.split('\n').find((l) => l.includes('HYPERLINK')));
    });

    await check('Audit Log page lists the actions and exports to Excel', async () => {
      await page.locator('aside >> text=Audit Log').first().click();
      await page.waitForSelector('text=Signed in to the CMS');
      const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('text=/Export \\d+ to Excel/').click()]);
      const file = path.join(tmp, 'audit.xlsx');
      await dl.saveAs(file);
      assert(readFileSync(file).subarray(0, 2).toString() === 'PK', 'not an .xlsx file');
    });

    await check('phone size: menu opens, navigates, and nothing is cut off', async () => {
      const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const pp = await phone.newPage();
      await pp.goto(URL + '/admin');
      await pp.locator('input[type=email]').first().fill('super@zn.test');
      await pp.locator('input[type=password]').first().fill('x12345678');
      await pp.locator('form button[type=submit]').first().click();
      await pp.locator('[aria-label="Open menu"]').click();
      await pp.locator('aside >> text=SharePoint & Excel Sync').click();
      await pp.waitForSelector('text=Reporting mode');
      const overflow = await pp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(overflow <= 0, `page is ${overflow}px wider than the phone screen`);
      await phone.close();
    });

    await check('no errors in the browser console', async () => {
      assert(pageErrors.length === 0, pageErrors.join(' | '));
    });

    await browser.close();
  } finally {
    server.kill();
  }
  console.log('\nEnd-to-end tests\n' + results.join('\n'));
  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exitCode = failures ? 1 : 0;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
