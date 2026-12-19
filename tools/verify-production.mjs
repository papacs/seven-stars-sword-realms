// Run online checks serially, preserving logs and fresh reports/screenshots for this deployment.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, copyFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const previews = resolve(cwd, '../previews');
const output = resolve(process.env.REPORT_DIR ?? join(previews, `production-${Date.now()}`));
const base = process.env.GAME_URL ?? 'https://play1.heyluckyme.com/';
const env = { ...process.env, GAME_URL: base, RELEASE_URL: base };
const summary = { url: base, startedAt: new Date().toISOString(), physicalPhoneTested: false, suites: [] };
mkdirSync(output, { recursive: true });
const save = () => writeFileSync(join(output, 'verification.json'), JSON.stringify(summary, null, 2));
const jobs = [
  ['release', 'verify-release.mjs'],
  ['loading', 'verify-loading.mjs', [], 'loading-verification.json'],
  // Reuse each loaded scene for input, sword effects and story rather than repeatedly cold-booting.
  ['controls-mobile-story', 'verify-live-controls.mjs', [], 'production-controls-verification.json'],
];
try {
  for (const [name, script, args = [], report] of jobs) {
    console.log(`Starting production check: ${name}`);
    const started = Date.now();
    let log = '';
    const child = spawn(process.execPath, [join(cwd, 'tools', script), ...args], { cwd, env, windowsHide: true });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { log += data; process.stdout.write(data); });
    const code = await new Promise((done, fail) => { child.on('error', fail); child.on('close', done); });
    writeFileSync(join(output, `${name}.log`), log);
    if (report && existsSync(join(previews, report)) && statSync(join(previews, report)).mtimeMs >= started - 1000) {
      copyFileSync(join(previews, report), join(output, report));
    }
    for (const file of readdirSync(previews)) {
      if (file.endsWith('.png') && statSync(join(previews, file)).mtimeMs >= started - 1000) {
        copyFileSync(join(previews, file), join(output, file));
      }
    }
    summary.suites.push({ name, passed: code === 0, exitCode: code, elapsedMs: Date.now() - started, log: `${name}.log`, report });
    save();
    if (code !== 0) throw new Error(`${name} failed; see ${join(output, `${name}.log`)}`);
    console.log(`Passed production check: ${name}`);
  }
  summary.passed = true;
} catch (error) {
  summary.passed = false; summary.error = String(error); console.error(error); process.exitCode = 1;
} finally {
  summary.finishedAt = new Date().toISOString(); save();
  console.log(`Production evidence: ${output}`);
}
