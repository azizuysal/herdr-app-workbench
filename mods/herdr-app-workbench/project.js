import { changes as gitChanges } from './git.js';

const MAX_ROWS = 5000;
const MAX_DIRECTORY_ENTRIES = 2000;
const join = (base, path) => path ? `${base.replace(/\/$/, '')}/${path}` : base;
const inside = (path, root) => path === root || path.startsWith(`${root.replace(/\/$/, '')}/`);
const relative = (path, root) => path === root ? '' : path.slice(root.replace(/\/$/, '').length + 1);

export function visibleFileRows(rows, expanded) {
  const visible = [];
  let collapsedDepth = Infinity;
  for (const row of rows) {
    if (row.depth > collapsedDepth) continue;
    visible.push(row);
    collapsedDepth = row.dir && !expanded.has(row.path) ? row.depth : Infinity;
  }
  return visible;
}

export function changeRows(changes, layout, collapsed) {
  const byName = (a, b) => a.name.localeCompare(b.name);
  if (layout === 'flat') {
    return Array.from(changes, ([path, { xy }]) => ({ path, name: path, depth: 0, change: xy })).sort(byName);
  }
  const root = new Map();
  for (const [path, { xy }] of changes) {
    const parts = path.split('/');
    let entries = root, prefix = '';
    for (const name of parts.slice(0, -1)) {
      const folder = name + '/';
      prefix += folder;
      if (!entries.has(folder)) entries.set(folder, { path: prefix, name, dir: true, children: new Map() });
      entries = entries.get(folder).children;
    }
    const name = parts[parts.length - 1];
    entries.set(name, { path, name, change: xy });
  }
  const rows = [];
  function append(entries, depth) {
    const sorted = [...entries.values()].sort((a, b) => Number(!!b.dir) - Number(!!a.dir) || byName(a, b));
    for (const { children, ...row } of sorted) {
      rows.push({ ...row, depth });
      if (children && !collapsed.has(row.path)) append(children, depth + 1);
    }
  }
  append(root, 0);
  return rows;
}

async function list(exec, cwd) {
  const script = `count=0
for f in "$1"/* "$1"/.[!.]* "$1"/..?*; do
  [ -e "$f" ] || [ -L "$f" ] || continue
  name=\${f##*/}
  [ "$name" = .git ] && continue
  if [ "$count" -ge "$2" ]; then printf 'L\\0'; break; fi
  count=$((count + 1))
  if [ -L "$f" ]; then type=l
  elif [ -d "$f" ]; then
    type=d
    if [ -e "$f/.git" ]; then type=r; fi
  elif [ -f "$f" ]; then type=f
  else type=s
  fi
  printf '%s\\0%s\\0' "$type" "$name"
done`;
  const result = await exec('sh', ['-c', script, 'sh', cwd, String(MAX_DIRECTORY_ENTRIES)], { cwd });
  if (result.code !== 0) throw new Error(result.stderr?.trim() || `Directory listing exited with code ${result.code}`);
  const parts = result.stdout.split('\0');
  const entries = [];
  let limited = false;
  for (let i = 0; i < parts.length && parts[i]; i++) {
    if (parts[i] === 'L') { limited = true; break; }
    const type = parts[i];
    entries.push({ name: parts[++i], dir: type === 'd' || type === 'r', link: type === 'l', special: type === 's', repo: type === 'r' });
  }
  return { entries, limited };
}

async function repositoryRoot(exec, cwd) {
  const result = await exec('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'rev-parse', '--show-prefix'], { cwd });
  if (result.code === 0) {
    const prefix = result.stdout.replace(/\n$/, '').split('/').filter(Boolean);
    let root = cwd;
    for (const part of prefix) root = root.slice(0, root.lastIndexOf('/')) || '/';
    return root;
  }
  if (/not a git repository|invalid gitfile format|not a gitdir/i.test(result.stderr || '')) return null;
  throw new Error(result.stderr?.trim() || `Git exited with code ${result.code}`);
}

export async function snapshot(exec, cwd, expanded, { previous, dirty } = {}) {
  cwd = cwd.replace(/\/$/, '') || '/';
  const open = expanded instanceof Set ? expanded : new Set(expanded || []);
  const listings = new Map();
  const repoSet = new Set();
  // Keep checking the route to repositories discovered while browsing this workspace.
  const repoParents = new Set();
  for (const repo of previous?.repos || []) {
    if (!inside(repo, cwd)) continue;
    let path = relative(repo, cwd);
    while (path.includes('/')) {
      path = path.slice(0, path.lastIndexOf('/'));
      repoParents.add(path);
    }
  }
  const errors = [];
  const report = (repo, error) => errors.push(`Git status unavailable for ${repo}: ${String(error.message || error).split('\n')[0].slice(0, 200)}`);
  try {
    const root = await repositoryRoot(exec, cwd);
    if (root) repoSet.add(root);
  } catch (error) { report(cwd, error); }
  let limited = false;
  let count = 0;
  async function scan(path, visible) {
    const listing = await list(exec, join(cwd, path));
    if (visible) {
      limited ||= listing.limited;
      listings.set(path, listing.entries);
    }
    for (const entry of listing.entries) {
      if (entry.repo) {
        const candidate = join(cwd, path ? `${path}/${entry.name}` : entry.name);
        try {
          if (await repositoryRoot(exec, candidate) === candidate) repoSet.add(candidate);
        } catch (error) { report(candidate, error); }
      }
    }
    for (const entry of listing.entries) {
      if (visible && ++count > MAX_ROWS) limited = true;
      if (!entry.dir) continue;
      const child = path ? `${path}/${entry.name}` : entry.name;
      const showChildren = visible && count <= MAX_ROWS && open.has(child);
      if (showChildren || repoParents.has(child)) await scan(child, showChildren);
    }
  }
  await scan('', true);
  const repos = [...repoSet].sort((a, b) => b.length - a.length);
  const statuses = new Map();
  for (const repo of repos) {
    const cached = previous?._statuses?.get(repo);
    const reuse = cached && Array.isArray(dirty) && dirty.every(path => typeof path === 'string' && path.startsWith('/') && !inside(path, repo) && !inside(repo, path));
    try {
      statuses.set(repo, reuse ? cached : await gitChanges(exec, repo, null));
    } catch (error) {
      report(repo, error);
      statuses.set(repo, null);
    }
  }
  const changes = new Map();
  for (const repo of [...repos].reverse()) {
    for (const change of (statuses.get(repo) || new Map()).values()) {
      const absolute = join(repo, change.path);
      if (!inside(absolute, cwd) || repos.some(other => other !== repo && inside(other, repo) && inside(absolute, other))) continue;
      const path = relative(absolute, cwd);
      if (path) changes.set(path, { ...change, repo });
    }
  }
  const children = new Map();
  for (const [path, entries] of listings) children.set(path, new Map(entries.map(entry => [entry.name, entry])));
  for (const path of changes.keys()) {
    const parts = path.split('/');
    for (let i = 0; i < parts.length; i++) {
      const parent = parts.slice(0, i).join('/');
      const entries = children.get(parent);
      if (!entries) break;
      if (!entries.has(parts[i])) entries.set(parts[i], { name: parts[i], dir: i < parts.length - 1 });
      const child = parts.slice(0, i + 1).join('/');
      if (i < parts.length - 1 && !entries.get(parts[i]).dir) break;
      if (i < parts.length - 1 && open.has(child) && !children.has(child)) children.set(child, new Map());
    }
  }
  const marked = new Set();
  for (const path of changes.keys()) {
    const parts = path.split('/');
    while (parts.length) { marked.add(parts.join('/')); parts.pop(); }
  }
  const rows = [];
  function render(parent, depth) {
    const entries = [...(children.get(parent)?.values() || [])].sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (rows.length >= MAX_ROWS) { limited = true; return; }
      const path = parent ? `${parent}/${entry.name}` : entry.name;
      const row = { path, name: entry.name, dir: entry.dir, depth };
      if (changes.has(path)) row.change = changes.get(path).xy;
      if (marked.has(path)) row.dirty = true;
      if (entry.link) row.link = true;
      if (entry.special) row.special = true;
      rows.push(row);
      if (entry.dir && open.has(path)) render(path, depth + 1);
    }
  }
  render('', 0);
  const result = { rows, changes, repos, limited, errors };
  Object.defineProperty(result, '_statuses', { value: statuses });
  return result;
}
