import { regularFile } from "./files.js";

const gitOptions = ["--no-optional-locks", "-c", "core.fsmonitor=false"];

async function git(exec, cwd, on, args, options = []) {
  return exec("env", ["GIT_NO_LAZY_FETCH=1", "git", ...gitOptions, ...options, ...args], { cwd, on });
}

function requireSuccess(result) {
  if (result.code !== 0) throw new Error(result.stderr?.trim() || `Git exited with code ${result.code}`);
  return result.stdout;
}

async function filterOverrides(exec, cwd, on) {
  const config = await git(exec, cwd, on, ["config", "--null", "--get-regexp", "^filter\\..*\\.(clean|process)$"]);
  if (config.code === 1) return [];
  requireSuccess(config);
  const names = new Set();
  for (const entry of config.stdout.split("\0")) {
    const newline = entry.indexOf("\n");
    if (newline < 0 || !entry.slice(newline + 1)) continue;
    const match = /^filter\.(.*)\.(?:clean|process)$/i.exec(entry.slice(0, newline));
    if (match) names.add(match[1]);
  }
  const options = [];
  for (const name of names) options.push("-c", `filter.${name}.process=`, "-c", `filter.${name}.clean=false`, "-c", `filter.${name}.required=true`);
  return options;
}

function relativeToPrefix(path, prefix) {
  const from = prefix.split("/").filter(Boolean);
  const to = path.split("/");
  let common = 0;
  while (common < from.length && common < to.length && from[common] === to[common]) common++;
  return [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/");
}

export async function changes(exec, cwd, on) {
  const location = await git(exec, cwd, on, ["rev-parse", "--show-prefix"]);
  if (location.code !== 0) {
    if (/not a git repository/i.test(location.stderr || "")) return new Map();
    requireSuccess(location);
  }
  const prefix = location.stdout.replace(/\n$/, "");
  const filters = await filterOverrides(exec, cwd, on);
  const status = requireSuccess(await git(exec, cwd, on, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=dirty"], filters));
  const fields = status.split("\0");
  const result = new Map();
  for (let i = 0; i < fields.length && fields[i]; i++) {
    const entry = fields[i];
    const xy = entry.slice(0, 2);
    const path = entry.slice(3);
    const original = /[RC]/.test(xy) ? fields[++i] : undefined;
    if (prefix && !path.startsWith(prefix)) continue;
    const relative = relativeToPrefix(path, prefix);
    const change = { xy, path: relative };
    if (original !== undefined) change.original = relativeToPrefix(original, prefix);
    result.set(relative, change);
  }
  return result;
}

export async function previewDiff(exec, cwd, on, change, mode) {
  if (mode !== "staged" && mode !== "working") throw new Error(`Unknown diff mode: ${mode}`);
  if (change.xy === "??") {
    if (mode === "staged") return "";
    const path = `./${change.path}`;
    await regularFile(exec, cwd, change.path, on);
    const size = await exec("sh", ["-c", "wc -c < \"$1\"", "sh", path], { cwd, on });
    const bytes = Number(requireSuccess(size).trim());
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error("Could not determine file size.");
    if (bytes > 1024 * 1024) return "File is too large to preview (limit: 1 MiB).";
    const result = await git(exec, cwd, on, ["diff", "--no-index", "--no-ext-diff", "--no-textconv", "--no-color", "--", "/dev/null", path]);
    if (result.code === 0 || result.code === 1) return result.stdout;
    return requireSuccess(result);
  }
  const filters = await filterOverrides(exec, cwd, on);
  const args = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=dirty"];
  if (mode === "staged") args.push("--cached");
  args.push("--", `:(literal)${change.path}`);
  if (mode === "staged" && change.original) args.push(`:(literal)${change.original}`);
  return requireSuccess(await git(exec, cwd, on, args, filters));
}
