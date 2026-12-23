#!/usr/bin/env node
/**
 * Create .env.live (or .env.test) from its example file, filling in the Firebase settings.
 *
 *   npm run make:env:live          ->  writes .env.live
 *   npm run make:env:test          ->  writes .env.test
 *   add  -- --force                ->  replace an existing file (a backup copy is kept)
 *
 * It asks you to paste the "firebaseConfig" block that the Firebase console shows when you
 * add a Web app (Project settings > Your apps), e.g.
 *
 *   const firebaseConfig = {
 *     apiKey: "AIza...",
 *     authDomain: "my-project.firebaseapp.com",
 *     projectId: "my-project",
 *     ...
 *   };
 *
 * and copies each value into the matching VITE_FIREBASE_... line. Everything else in the
 * example file (Power Automate addresses, token, reCAPTCHA key...) is kept as it is, to fill
 * in later with a text editor. The file is never committed (.gitignore covers .env*).
 */
import { readFileSync, writeFileSync, existsSync, copyFileSync, constants } from 'node:fs';
import { createInterface } from 'node:readline';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.argv.includes('test') ? 'test' : 'live';
const force = process.argv.includes('--force');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const example = resolve(root, `.env.${env}.example`);
const target = resolve(root, `.env.${env}`);

/** firebaseConfig key -> line in the .env file */
const KEYS = {
  apiKey: 'VITE_FIREBASE_API_KEY',
  authDomain: 'VITE_FIREBASE_AUTH_DOMAIN',
  projectId: 'VITE_FIREBASE_PROJECT_ID',
  storageBucket: 'VITE_FIREBASE_STORAGE_BUCKET',
  messagingSenderId: 'VITE_FIREBASE_MESSAGING_SENDER_ID',
  appId: 'VITE_FIREBASE_APP_ID'
};

function fail(message) {
  console.error(`\n✘ ${message}\n`);
  process.exit(1);
}

if (!existsSync(example)) fail(`${example} is missing. Run this from the project folder after "git pull".`);

console.log(`\nCreating .env.${env}`);
console.log('Paste the firebaseConfig block from the Firebase console (Project settings > Your apps),');
console.log('then press Enter. It ends at the closing "}".\n');

const rl = createInterface({ input: process.stdin, terminal: false });
let pasted = '';
// The whole snippet from the console may be pasted, including "import { initializeApp } ..."
// lines, which also contain "}". So only stop at a "}" once the settings themselves have begun.
let started = false;
rl.on('line', (line) => {
  pasted += line + '\n';
  if (/firebaseConfig|apiKey/.test(line)) started = true;
  if (started && /^\s*\}/.test(line)) rl.close();
});

rl.on('close', () => {
  const values = {};
  for (const key of Object.keys(KEYS)) {
    // matches  apiKey: "value"  /  apiKey: 'value'  /  "apiKey": "value"
    const m = pasted.match(new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`));
    if (m) values[key] = m[1].trim();
  }

  const missing = ['apiKey', 'authDomain', 'projectId', 'appId'].filter((k) => !values[k]);
  if (missing.length) {
    fail(`Couldn't find ${missing.join(', ')} in what you pasted. Copy the whole firebaseConfig block and try again.`);
  }
  if (env === 'live' && values.projectId === 'zn-qsa-reporting-system-test') {
    fail('That is the TEST project. For .env.live, paste the config of the LIVE project.');
  }

  let text = readFileSync(example, 'utf8');
  for (const [key, name] of Object.entries(KEYS)) {
    if (values[key] === undefined) continue;
    text = text.replace(new RegExp(`^${name}=.*$`, 'm'), `${name}=${values[key]}`);
  }

  // The existence check and the write are one step (no gap for the file to change in between):
  // without --force the file is only created if it doesn't exist yet ("wx").
  if (force) {
    const backup = `${target}.backup-${Date.now()}`;
    try {
      copyFileSync(target, backup, constants.COPYFILE_EXCL);
      console.log(`Kept a copy of the old file: ${backup}`);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err; // nothing to back up
    }
    writeFileSync(target, text);
  } else {
    try {
      writeFileSync(target, text, { flag: 'wx' });
    } catch (err) {
      if (err.code === 'EEXIST') fail(`.env.${env} already exists. To replace it, run:  npm run make:env:${env} -- --force`);
      throw err;
    }
  }

  console.log(`\n✔ .env.${env} created for project "${values.projectId}".`);
  console.log('  Firebase settings are filled in. Still to fill in with a text editor, when ready:');
  console.log('  Power Automate addresses (VITE_FLOW_URL_...), VITE_FLOW_TOKEN, VITE_EVIDENCE_FOLDER_URL,');
  console.log('  VITE_RECAPTCHA_SITE_KEY. The file stays on this PC only (it is never committed).\n');
});
