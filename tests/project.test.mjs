import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { changeRows, snapshot, visibleFileRows } from '../mods/herdr-app-workbench/project.js';

const run = promisify(execFile);
async function exec(command, args, { cwd }) {
  try {
    const { stdout, stderr } = await run(command, args, { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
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
async function init(dir) {
  await git(dir, 'init', '-q');
  await git(dir, 'config', 'user.name', 'Test');
  await git(dir, 'config', 'user.email', 'test@example.invalid');
}
async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'herdr-tree-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('flat and tree show the same changed files and Git badges even when a file becomes a directory', async t => {
  const dir = await temporary(t);
  await init(dir);
  await writeFile(join(dir, 'lib'), 'old\n');
  await writeFile(join(dir, 'clean'), 'unchanged\n');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'base');
  await rm(join(dir, 'lib'));
  await mkdir(join(dir, 'lib', 'src'), { recursive: true });
  await writeFile(join(dir, 'lib/src/new'), 'new\n');
  const model = await snapshot(exec, dir, new Set());
  const flat = changeRows(model.changes, 'flat', new Set());
  assert.deepEqual(flat.map(r => [r.name, r.change]), [['lib', ' D'], ['lib/src/new', '??']]);
  const tree = changeRows(model.changes, 'tree', new Set());
  assert.deepEqual(tree.map(r => [r.name, r.depth]), [['lib', 0], ['src', 1], ['new', 2], ['lib', 0]]);
  assert.deepEqual(tree.filter(r => !r.dir).map(r => [r.path, r.change]).sort(), flat.map(r => [r.path, r.change]));
  assert.deepEqual(changeRows(model.changes, 'tree', new Set(['lib/'])).map(r => r.path), ['lib/', 'lib']);
});

test('shows nested repositories, deleted folders, unusual names and symlink leaves', async t => {
  const dir = await temporary(t);
  await init(dir);
  await mkdir(join(dir, 'gone'));
  await writeFile(join(dir, 'gone', 'old'), 'old');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'base');
  await rm(join(dir, 'gone'), { recursive: true });
  await mkdir(join(dir, 'nested'));
  await init(join(dir, 'nested'));
  await writeFile(join(dir, 'nested', 'new\nfile'), 'new');
  await symlink('nested', join(dir, 'linked'));
  const result = await snapshot(exec, dir, new Set(['gone', 'nested', 'linked']));
  assert.equal(result.limited, false);
  assert.equal(result.changes.get('gone/old').xy, ' D');
  assert.deepEqual(result.changes.get('nested/new\nfile'), { xy: '??', path: 'new\nfile', repo: join(dir, 'nested') });
  assert(result.rows.find(row => row.path === 'gone').dirty);
  assert(result.rows.find(row => row.path === 'gone/old'));
  assert(result.rows.find(row => row.path === 'nested/new\nfile'));
  assert(result.rows.find(row => row.path === 'linked').link);
  assert(!result.rows.some(row => row.path.startsWith('linked/')));
  assert(result.repos.includes(join(dir, 'nested')));
});

test('restricts changes to workspace subdirectory and reuses unaffected repository status', async t => {
  const dir = await temporary(t);
  await init(dir);
  await mkdir(join(dir, 'sub'));
  await writeFile(join(dir, 'outside'), 'outside');
  await writeFile(join(dir, 'sub', 'inside'), 'inside');
  const sub = join(dir, 'sub');
  const first = await snapshot(exec, sub, new Set());
  assert.equal(first.changes.has('outside'), false);
  assert.equal(first.changes.get('inside').repo, dir);
  let statusCalls = 0;
  const countingExec = async (...args) => {
    if (args[1].includes('status')) statusCalls++;
    return exec(...args);
  };
  await snapshot(countingExec, sub, new Set(), { previous: first, dirty: ['/unrelated/change'] });
  assert.equal(statusCalls, 0);
  await snapshot(countingExec, sub, new Set(), { previous: first });
  assert.equal(statusCalls, 1);
});

test('collapsing a workspace folder preserves its row, siblings and nested repository changes across refresh', async t => {
  const dir = await temporary(t);
  const group = join(dir, 'group'), repo = join(group, 'repo');
  await mkdir(repo, { recursive: true });
  await init(repo);
  await writeFile(join(repo, 'first'), 'first');
  await writeFile(join(dir, 'sibling'), 'sibling');
  const expanded = await snapshot(exec, dir, new Set(['group', 'group/repo']));
  assert(expanded.rows.some(row => row.path === 'group/repo/first'));
  const collapsed = new Set();
  assert.deepEqual(visibleFileRows(expanded.rows, collapsed).map(row => row.path), ['group', 'sibling']);
  await writeFile(join(repo, 'second'), 'second');
  const refreshed = await snapshot(exec, dir, collapsed, { previous: expanded });
  assert.deepEqual(refreshed.rows.map(row => row.path), ['group', 'sibling']);
  assert.deepEqual([...refreshed.changes.keys()].sort(), ['group/repo/first', 'group/repo/second']);
  const closed = changeRows(refreshed.changes, 'tree', new Set(['group/']));
  assert.deepEqual(closed.map(row => row.path), ['group/']);
  await rm(repo, { recursive: true });
  const removed = await snapshot(exec, dir, collapsed, { previous: refreshed });
  assert.equal(removed.changes.size, 0);
});

test('reads a worktree with a .git file and a workspace outside Git', async t => {
  const dir = await temporary(t);
  const main = join(dir, 'main');
  const worktree = join(dir, 'worktree');
  await mkdir(main);
  await init(main);
  await writeFile(join(main, 'file'), 'base');
  await git(main, 'add', '.');
  await git(main, 'commit', '-qm', 'base');
  await git(main, 'worktree', 'add', '-q', worktree, '-b', 'other');
  await writeFile(join(worktree, 'file'), 'changed');
  const result = await snapshot(exec, dir, new Set(['worktree']));
  assert.equal(result.changes.get('worktree/file').xy, ' M');
  assert.equal(result.changes.get('worktree/file').repo, worktree);
});

test('keeps other repositories visible when Git status fails and ignores invalid markers', async t => {
  const dir = await temporary(t);
  for (const name of ['bad', 'good', 'invalid']) await mkdir(join(dir, name));
  await init(join(dir, 'bad'));
  await init(join(dir, 'good'));
  await mkdir(join(dir, 'invalid', '.git'));
  await writeFile(join(dir, 'bad', 'file'), 'bad');
  await writeFile(join(dir, 'good', 'file'), 'good');
  const failingExec = async (command, args, options) => {
    if (args.includes('status') && options.cwd === join(dir, 'bad')) {
      return { code: 1, stdout: '', stderr: 'status blocked' };
    }
    return exec(command, args, options);
  };
  const result = await snapshot(failingExec, dir, new Set(['bad', 'good', 'invalid']));
  assert(result.rows.some(row => row.path === 'bad/file'));
  assert.equal(result.changes.get('good/file').xy, '??');
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /status blocked/);
  assert(!result.repos.includes(join(dir, 'invalid')));
});

test('invalidates cached status when a changed directory contains the repo', async t => {
  const dir = await temporary(t);
  const nested = join(dir, 'nested');
  await mkdir(nested);
  await init(nested);
  await writeFile(join(nested, 'file'), 'first');
  const first = await snapshot(exec, dir, new Set(['nested']));
  let statusCalls = 0;
  const countingExec = async (...args) => {
    if (args[1].includes('status')) statusCalls++;
    return exec(...args);
  };
  await snapshot(countingExec, dir, new Set(['nested']), { previous: first, dirty: [dir] });
  assert.equal(statusCalls, 1);
});

test('does not synthesize deleted children through a replacement symlink', async t => {
  const dir = await temporary(t);
  await init(dir);
  await mkdir(join(dir, 'folder'));
  await writeFile(join(dir, 'folder', 'file'), 'tracked');
  await git(dir, 'add', '.');
  await git(dir, 'commit', '-qm', 'base');
  await rm(join(dir, 'folder'), { recursive: true });
  await symlink('/tmp', join(dir, 'folder'));
  const result = await snapshot(exec, dir, new Set(['folder']));
  assert(result.rows.find(row => row.path === 'folder').link);
  assert(!result.rows.some(row => row.path.startsWith('folder/')));
});
