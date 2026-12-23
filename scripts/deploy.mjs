/**
 * Safe, manual deployment to the TEST or LIVE system.
 *
 *   npm run deploy:test      ->  zn-qsa-reporting-system-test
 *   npm run deploy:live      ->  the live project (qsareporting.zambia-airways.com)
 *
 * What it does, in order (it stops at the first problem and changes nothing):
 *   1. Reads the settings for that environment only (.env.test or .env.live).
 *   2. Checks them: right environment name, right Firebase project (must match .firebaserc),
 *      required keys present, emulators off, and for LIVE that no test flow URL or token is reused.
 *   3. Runs the type check and the automated tests.
 *   4. Builds the site with ONLY those settings (nothing from .env.local can leak in).
 *   5. Checks the built site really points at the intended project and not the other one.
 *   6. LIVE only: needs a clean, committed copy of main and asks you to type DEPLOY LIVE.
 *   7. Publishes the database rules and the site together (they depend on each other).
 *
 * Options: --skip-tests (test only, for emergencies), --yes (test only, no questions)
 */
import { execSync, spawnSync } from 'child_process';
import { existsSync, readFileSync, readdirSync } from 'fs';
import path from 'path';
import readline from 'readline';

const ROOT = process.cwd();
const target = process.argv[2];
const flags = new Set(process.argv.slice(3));

const green = (m) => console.log(`\x1b[32m✔\x1b[0m ${m}`);
const step = (m) => console.log(`\n\x1b[36m▶\x1b[0m ${m}`);
const warn = (m) => console.log(`\x1b[33m!\x1b[0m ${m}`);
class Stop extends Error {}
const stop = (m) => {
  throw new Stop(m);
};

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (a) => { rl.close(); resolve(a.trim()); }));
}

/** Parses KEY=value lines (no variable expansion; quotes removed). */
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const key = line.slice(0, line.indexOf('=')).trim();
    out[key] = line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

function readEnvFile(name) {
  const file = path.join(ROOT, name);
  return existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : null;
}

/**
 * Runs a Node.js program (TypeScript, Vitest, Vite, Firebase CLI) directly with this Node, without
 * a shell. Arguments are passed as a list, so nothing in them is ever interpreted by a shell; this
 * also works the same on Windows, where npm/npx/firebase are .cmd files that would need one.
 */
function runNode(label, script, args, env) {
  const res = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit', env });
  if (res.status !== 0) stop(`${label} failed.`);
}

/** Path of a tool inside this project's node_modules (installed by npm ci). */
function localTool(relPath) {
  const file = path.join(ROOT, 'node_modules', relPath);
  if (!existsSync(file)) stop(`${relPath} is missing. Run:  npm ci`);
  return file;
}

/** Path of the Firebase CLI's program file (installed in the project or globally with npm). */
function firebaseCli() {
  const candidates = [path.join(ROOT, 'node_modules', 'firebase-tools')];
  try {
    candidates.push(path.join(execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), 'firebase-tools'));
  } catch {
    /* npm not on PATH */
  }
  const dir = candidates.find((d) => existsSync(path.join(d, 'lib', 'bin', 'firebase.js')));
  if (!dir) stop('Firebase CLI not found. Install it with:  npm install -g firebase-tools');
  return path.join(dir, 'lib', 'bin', 'firebase.js');
}

const REQUIRED = [
  'VITE_APP_ENV',
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
  'VITE_FLOW_TOKEN'
];
const FLOW_KEYS = [
  'VITE_FLOW_URL_HAZARD',
  'VITE_FLOW_URL_OCCURRENCE',
  'VITE_FLOW_URL_CONCERN',
  'VITE_FLOW_URL_RECEIPTS',
  'VITE_FLOW_URL_ACCOUNTS'
];

async function main() {
  if (target !== 'test' && target !== 'live') stop('Say which system:  npm run deploy:test   or   npm run deploy:live');
  const live = target === 'live';
  const label = live ? 'LIVE' : 'TEST';

  // 1. Settings ---------------------------------------------------------------------------------
  step(`Reading .env.${target}`);
  const env = readEnvFile(`.env.${target}`);
  if (!env) stop(`.env.${target} not found. Copy .env.${target}.example to .env.${target} and fill it in (docs/ENVIRONMENTS.md).`);

  const rc = JSON.parse(readFileSync(path.join(ROOT, '.firebaserc'), 'utf8'));
  const expectedProject = rc.projects?.[target];

  // 2. Checks -----------------------------------------------------------------------------------
  step('Checking the settings');
  for (const k of REQUIRED) if (!env[k]) stop(`.env.${target} is missing ${k}.`);
  if (env.VITE_APP_ENV !== target) stop(`VITE_APP_ENV in .env.${target} is "${env.VITE_APP_ENV}", it must be "${target}".`);
  if (!expectedProject || expectedProject.startsWith('REPLACE')) {
    stop(`The ${target} project isn't set in .firebaserc yet. Put the live project ID under "projects" -> "${target}".`);
  }
  if (env.VITE_FIREBASE_PROJECT_ID !== expectedProject) {
    stop(`.env.${target} points at project "${env.VITE_FIREBASE_PROJECT_ID}" but .firebaserc says the ${target} project is "${expectedProject}".`);
  }
  if (String(env.VITE_USE_FIREBASE_EMULATORS).toLowerCase() === 'true') stop('VITE_USE_FIREBASE_EMULATORS must be false for a deployment.');
  for (const k of FLOW_KEYS) if (!env[k]) warn(`${k} is empty: that part of Power Automate will be switched off on ${label}.`);

  const other = readEnvFile(`.env.${live ? 'test' : 'live'}`);
  if (other) {
    if (other.VITE_FIREBASE_PROJECT_ID === env.VITE_FIREBASE_PROJECT_ID) stop('.env.test and .env.live use the same Firebase project.');
    if (live) {
      if (other.VITE_FLOW_TOKEN && other.VITE_FLOW_TOKEN === env.VITE_FLOW_TOKEN) stop('LIVE uses the same flow token as TEST. Create a new token for live.');
      for (const k of FLOW_KEYS) if (env[k] && env[k] === other[k]) stop(`LIVE ${k} is the same as TEST. Live cases must go to the live flow.`);
    }
  }
  green(`Settings are for ${label} (${expectedProject}).`);

  // 6a. LIVE: only from a clean, committed main ----------------------------------------------------
  let gitInfo = 'unknown';
  try {
    gitInfo = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
    const branch = execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf8' }).trim();
    const dirty = execSync('git status --porcelain', { encoding: 'utf8' }).trim();
    if (live && branch !== 'main') stop(`LIVE is published from main only (you are on "${branch}"). Run: git checkout main && git pull`);
    if (live && dirty) stop('LIVE needs a clean copy: you have changes that are not committed. Commit or discard them first.');
    if (dirty) warn('You have uncommitted changes; they will be included in this TEST deployment.');
    gitInfo = `${branch}@${gitInfo}`;
  } catch (e) {
    if (e instanceof Stop) throw e;
    if (live) stop('LIVE deployments need git (to prove which version is published).');
  }

  // 3. Checks and tests -------------------------------------------------------------------------
  if (flags.has('--skip-tests') && !live) warn('Skipping tests (--skip-tests).');
  else {
    step('Type check');
    runNode('The type check', localTool('typescript/bin/tsc'), ['--noEmit']);
    step('Automated tests');
    runNode('The automated tests', localTool('vitest/vitest.mjs'), ['run']);
  }

  // 4. Build with ONLY this environment's settings ------------------------------------------------
  step(`Building the ${label} site`);
  const buildEnv = { ...process.env };
  for (const k of Object.keys(buildEnv)) if (k.startsWith('VITE_')) delete buildEnv[k];
  // Every known setting is passed explicitly (empty when not set), so .env.local can't fill gaps
  const known = new Set([
    ...Object.keys(parseEnv(readFileSync(path.join(ROOT, `.env.${target}.example`), 'utf8'))),
    ...Object.keys(env)
  ]);
  for (const k of known) if (k.startsWith('VITE_')) buildEnv[k] = env[k] ?? '';
  runNode('The build', localTool('vite/bin/vite.js'), ['build', '--mode', target], buildEnv);

  // 5. The built site must point at the intended project only --------------------------------------
  step('Checking the built site');
  const assets = path.join(ROOT, 'dist', 'assets');
  const js = readdirSync(assets).filter((f) => f.endsWith('.js')).map((f) => readFileSync(path.join(assets, f), 'utf8')).join('\n');
  if (!js.includes(expectedProject)) stop(`The built site does not contain the project ID "${expectedProject}".`);
  if (other?.VITE_FIREBASE_PROJECT_ID && js.includes(other.VITE_FIREBASE_PROJECT_ID)) {
    stop(`The built site mentions the other project (${other.VITE_FIREBASE_PROJECT_ID}). Nothing was published.`);
  }
  green(`The site is built for ${expectedProject}.`);

  // 6b. Confirmation ------------------------------------------------------------------------------
  if (live) {
    console.log(`\nYou are about to publish version ${gitInfo} to the LIVE system used for real safety reports.`);
    const answer = await ask('Type DEPLOY LIVE to continue: ');
    if (answer !== 'DEPLOY LIVE') stop('Cancelled. Nothing was published.');
  } else if (!flags.has('--yes')) {
    const answer = await ask(`Publish ${gitInfo} to TEST (${expectedProject})? (y/N) `);
    if (!/^y(es)?$/i.test(answer)) stop('Cancelled. Nothing was published.');
  }

  // 7. Publish rules + site together ----------------------------------------------------------------
  step(`Publishing database rules and site to ${label}`);
  runNode('firebase deploy', firebaseCli(), ['deploy', '--only', 'firestore:rules,hosting', '--project', target, '-m', `${label} ${gitInfo}`]);
  green(`${label} is updated (${gitInfo}). Ask users to reload the page (Ctrl+Shift+R) if they had it open.`);
}

main().catch((e) => {
  console.error(`\n\x1b[31m✘ ${e instanceof Stop ? e.message : e?.stack || e}\x1b[0m`);
  process.exitCode = 1;
});
