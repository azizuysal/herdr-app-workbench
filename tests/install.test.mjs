import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const installer = resolve('install.sh');

test('installs only distributed mod files and refuses to overwrite', () => {
  const temp = mkdtempSync(join(tmpdir(), 'herdr-workbench-install-'));
  try {
    const source = join(temp, 'source');
    const mod = join(source, 'mods', 'herdr-app-workbench');
    const home = join(temp, 'app home');
    mkdirSync(mod, { recursive: true });
    copyFileSync(installer, join(source, 'install.sh'));
    for (const file of ['main.js', 'files.js', 'git.js', 'project.js', 'viewer.js', 'mod.json', 'icon.svg', 'herdr.d.ts', 'jsconfig.json', 'scratch.js', 'scratch.txt']) {
      writeFileSync(join(mod, file), file);
    }
    mkdirSync(join(home, 'mods', 'existing'), { recursive: true });
    mkdirSync(join(home, 'layouts'), { recursive: true });
    writeFileSync(join(home, 'mods', 'existing', 'main.js'), 'keep');
    writeFileSync(join(home, 'layouts', 'main.json'), 'keep');
    const env = { ...process.env, HERDR_APP_HOME: home };
    execFileSync('sh', [join(source, 'install.sh')], { env });
    const installed = join(home, 'mods', 'herdr-app-workbench');
    assert.deepEqual(readdirSync(installed).sort(), ['files.js', 'git.js', 'icon.svg', 'main.js', 'mod.json', 'project.js', 'viewer.js']);
    assert.equal(readFileSync(join(home, 'mods', 'existing', 'main.js'), 'utf8'), 'keep');
    assert.equal(readFileSync(join(home, 'layouts', 'main.json'), 'utf8'), 'keep');
    assert.deepEqual(readdirSync(home).sort(), ['layouts', 'mods']);
    writeFileSync(join(installed, 'main.js'), 'user change');
    const repeat = spawnSync('sh', [join(source, 'install.sh')], { env, encoding: 'utf8' });
    assert.notEqual(repeat.status, 0);
    assert.match(repeat.stderr, /already exists/);
    assert.equal(readFileSync(join(installed, 'main.js'), 'utf8'), 'user change');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('refuses a concurrent install without touching the destination', () => {
  const temp = mkdtempSync(join(tmpdir(), 'herdr-workbench-install-'));
  try {
    const source = join(temp, 'source');
    const mod = join(source, 'mods', 'herdr-app-workbench');
    const home = join(temp, 'home');
    mkdirSync(mod, { recursive: true });
    mkdirSync(join(home, '.herdr-app-workbench-install.lock'), { recursive: true });
    copyFileSync(installer, join(source, 'install.sh'));
    for (const file of ['main.js', 'files.js', 'git.js', 'project.js', 'viewer.js', 'mod.json']) writeFileSync(join(mod, file), file);
    const result = spawnSync('sh', [join(source, 'install.sh')], {
      env: { ...process.env, HERDR_APP_HOME: home }, encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /another installation/);
    assert.deepEqual(readdirSync(join(home, 'mods')), []);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('does not create a destination when a required source is missing', () => {
  const temp = mkdtempSync(join(tmpdir(), 'herdr-workbench-install-'));
  try {
    const source = join(temp, 'source');
    mkdirSync(join(source, 'mods', 'herdr-app-workbench'), { recursive: true });
    copyFileSync(installer, join(source, 'install.sh'));
    const home = join(temp, 'home');
    const result = spawnSync('sh', [join(source, 'install.sh')], {
      env: { ...process.env, HERDR_APP_HOME: home }, encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Missing mod file/);
    assert.throws(() => readdirSync(home), { code: 'ENOENT' });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
