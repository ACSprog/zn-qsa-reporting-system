/**
 * The deploy script must refuse to publish when settings could mix TEST and LIVE.
 * Each case runs the real script in a scratch folder; it stops before building anything.
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, copyFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

const SCRIPT = path.resolve('scripts/deploy.mjs');
const base = (env: string, project: string, extra = '') =>
  `VITE_APP_ENV=${env}\nVITE_FIREBASE_API_KEY=k\nVITE_FIREBASE_AUTH_DOMAIN=d\nVITE_FIREBASE_PROJECT_ID=${project}\nVITE_FIREBASE_APP_ID=a\nVITE_FLOW_TOKEN=tok-${env}\nVITE_FLOW_URL_HAZARD=https://flow/${env}\n${extra}`;

function run(target: string, files: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'deploy-'));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  copyFileSync('.env.test.example', path.join(dir, '.env.test.example'));
  copyFileSync('.env.live.example', path.join(dir, '.env.live.example'));
  const res = spawnSync('node', [SCRIPT, target], { cwd: dir, encoding: 'utf8', input: '' });
  return res.stdout + res.stderr;
}

const rc = (live = 'zn-live') => JSON.stringify({ projects: { test: 'zn-test', live } });

describe('deploy safety checks', () => {
  it('needs a target', () => {
    expect(run('', { '.firebaserc': rc() })).toMatch(/Say which system/);
  });

  it('needs the settings file for that environment', () => {
    expect(run('live', { '.firebaserc': rc() })).toMatch(/\.env\.live not found/);
  });

  it('refuses settings written for the other environment', () => {
    expect(run('live', { '.firebaserc': rc(), '.env.live': base('test', 'zn-live') })).toMatch(/must be "live"/);
  });

  it('refuses a project that does not match .firebaserc', () => {
    expect(run('live', { '.firebaserc': rc(), '.env.live': base('live', 'zn-test') })).toMatch(/\.firebaserc says the live project is "zn-live"/);
  });

  it('refuses until the live project is filled in', () => {
    expect(run('live', { '.firebaserc': rc('REPLACE_WITH_LIVE_PROJECT_ID'), '.env.live': base('live', 'x') })).toMatch(/isn't set in \.firebaserc/);
  });

  it('refuses LIVE reusing the TEST token', () => {
    const live = base('live', 'zn-live').replace('tok-live', 'tok-test');
    expect(run('live', { '.firebaserc': rc(), '.env.live': live, '.env.test': base('test', 'zn-test') })).toMatch(/same flow token as TEST/);
  });

  it('refuses LIVE reusing a TEST flow URL', () => {
    const live = base('live', 'zn-live').replace('https://flow/live', 'https://flow/test');
    expect(run('live', { '.firebaserc': rc(), '.env.live': live, '.env.test': base('test', 'zn-test') })).toMatch(/VITE_FLOW_URL_HAZARD is the same as TEST/);
  });

  it('refuses emulators in a deployment', () => {
    expect(run('test', { '.firebaserc': rc(), '.env.test': base('test', 'zn-test', 'VITE_USE_FIREBASE_EMULATORS=true') })).toMatch(/must be false/);
  });
});
