import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, rename, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { changes, previewDiff } from '../mods/herdr-app-workbench/git.js';

const run = promisify(execFile);
async function exec(command, args, { cwd }) {
  try {
    const { stdout, stderr } = await run(command, args, { cwd, encoding: 'utf8' });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (typeof error.code !== 'number') throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}
async function git(cwd, ...args) {
  const result = await exec('git', args, { cwd });
  assert.equal(result.code, 0, result.stderr);
}
async function repo(t) {
  const dir = await mkdtemp(join(tmpdir(), 'herdr-git-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await git(dir, 'init', '-q');
  await git(dir, 'config', 'user.name', 'Test');
  await git(dir, 'config', 'user.email', 'test@example.invalid');
  return dir;
}
const preview = (dir, change, mode) => previewDiff(exec, dir, undefined, change, mode);

test('unborn repository, untracked text, binary, and non-repository', async t => {
  const dir = await repo(t);
  await writeFile(join(dir, 'staged'), 'added\n');
  await git(dir, 'add', 'staged');
  await writeFile(join(dir, 'plain'), 'hello\n');
  await writeFile(join(dir, 'binary'), Buffer.from([0, 1, 2]));
  await symlink('plain', join(dir, 'link'));
  const map = await changes(exec, dir);
  await assert.rejects(preview(dir, map.get('link'), 'working'), /Symbolic links/);
  assert.equal(map.get('staged').xy, 'A ');
  assert.match(await preview(dir, map.get('staged'), 'staged'), /\+added/);
  assert.match(await preview(dir, map.get('plain'), 'working'), /\+hello/);
  assert.match(await preview(dir, map.get('binary'), 'working'), /Binary/);
  const outside = await mkdtemp(join(tmpdir(), 'herdr-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  assert.equal((await changes(exec, outside)).size, 0);
});

test('partial staging and deletion show the correct versions', async t => {
  const dir = await repo(t);
  await writeFile(join(dir, 'file'), 'base\n');
  await writeFile(join(dir, 'deleted'), 'remove\n');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'base');
  await writeFile(join(dir, 'file'), 'index\n');
  await git(dir, 'add', 'file');
  await writeFile(join(dir, 'file'), 'working\n');
  await rm(join(dir, 'deleted'));
  const map = await changes(exec, dir);
  assert.equal(map.get('file').xy, 'MM');
  const staged = await preview(dir, map.get('file'), 'staged');
  const working = await preview(dir, map.get('file'), 'working');
  assert.match(staged, /-base\n\+index/);
  assert.match(working, /-index\n\+working/);
  assert.match(await preview(dir, map.get('deleted'), 'working'), /-remove/);
});

test('subfolder retains staged rename and treats special filenames literally', async t => {
  const dir = await repo(t);
  await mkdir(join(dir, 'sub'));
  await writeFile(join(dir, 'old'), 'renamed content\n');
  await writeFile(join(dir, 'sub', 'a[1]'), 'old\n');
  await writeFile(join(dir, 'sub', 'a1'), 'unrelated\n');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'base');
  await rename(join(dir, 'old'), join(dir, 'sub', 'new'));
  await git(dir, 'add', '-A');
  await writeFile(join(dir, 'sub', 'a[1]'), 'changed\n');
  await writeFile(join(dir, 'sub', 'a1'), 'different\n');
  const sub = join(dir, 'sub');
  const map = await changes(exec, sub);
  assert.deepEqual(map.get('new'), { xy: 'R ', path: 'new', original: '../old' });
  const renamed = await preview(sub, map.get('new'), 'staged');
  assert.match(renamed, /rename from old/);
  assert.match(renamed, /rename to sub\/new/);
  const diff = await preview(sub, map.get('a[1]'), 'working');
  assert.match(diff, /\+changed/);
  assert.doesNotMatch(diff, /different/);
});


test('conflicts appear in status and have a working diff', async t => {
  const dir = await repo(t);
  await writeFile(join(dir, 'file'), 'base\n');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'base');
  await git(dir, 'checkout', '-qb', 'other');
  await writeFile(join(dir, 'file'), 'other\n');
  await git(dir, 'commit', '-qam', 'other');
  await git(dir, 'checkout', '-q', '-');
  await writeFile(join(dir, 'file'), 'current\n');
  await git(dir, 'commit', '-qam', 'current');
  assert.equal((await exec('git', ['merge', 'other'], { cwd: dir })).code, 1);
  const change = (await changes(exec, dir)).get('file');
  assert.equal(change.xy, 'UU');
  assert.match(await preview(dir, change, 'working'), /<<<<<<< /);
  assert.match(await preview(dir, change, 'staged'), /Unmerged path/);
});

test('rejects active filter commands before status or diff and allows unused filters', async t => {
  const dir = await repo(t);
  await writeFile(join(dir, 'file'), 'content\n');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'base');
  await git(dir, 'config', 'filter.example.clean', 'touch FILTER_EXECUTED');
  assert.equal((await changes(exec, dir)).size, 0);
  await writeFile(join(dir, '.gitattributes'), 'file filter=example\n');
  await writeFile(join(dir, 'file'), 'changed\n');
  await assert.rejects(changes(exec, dir), /clean filter.*failed/);
  await mkdir(join(dir, 'sub'));
  await assert.rejects(changes(exec, join(dir, 'sub')), /clean filter.*failed/);
  await assert.rejects(preview(dir, { xy: ' M', path: 'file' }, 'working'), /clean filter.*failed/);
  await assert.rejects(readFile(join(dir, 'FILTER_EXECUTED')), { code: 'ENOENT' });
});

test('excludes renames moving outside a selected subfolder and hides absolute untracked paths', async t => {
  const dir = await repo(t);
  await mkdir(join(dir, 'sub'));
  await writeFile(join(dir, 'sub', 'old'), 'content\n');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'base');
  await rename(join(dir, 'sub', 'old'), join(dir, 'new'));
  await git(dir, 'add', '-A');
  await writeFile(join(dir, 'sub', 'untracked'), 'new file\n');
  const sub = join(dir, 'sub');
  const map = await changes(exec, sub);
  assert.equal(map.has('../new'), false);
  const diff = await preview(sub, map.get('untracked'), 'working');
  assert.match(diff, /untracked/);
  assert.doesNotMatch(diff, new RegExp(dir));
});


test('reports oversized untracked files without returning a huge diff', async t => {
  const dir = await repo(t);
  await writeFile(join(dir, 'large'), Buffer.alloc(1024 * 1024 + 1, 65));
  const change = (await changes(exec, dir)).get('large');
  assert.match(await preview(dir, change, 'working'), /too large/);
});

test('an untracked path cannot traverse a replacement symlink', async t => {
  const dir = await repo(t);
  await mkdir(join(dir, 'folder'));
  await writeFile(join(dir, 'folder', 'note'), 'draft');
  const change = (await changes(exec, dir)).get('folder/note');
  await rename(join(dir, 'folder'), join(dir, 'moved'));
  await symlink('moved', join(dir, 'folder'));
  await assert.rejects(preview(dir, change, 'working'), /Symbolic links/);
});
