// The tree may have changed since the row was drawn. Verify the selected path again.
export async function regularFile(exec, cwd, path, on = null) {
  if (!path || path.split("/").some(part => !part || part === ".." || part === ".")) {
    throw new Error("Choose a file inside the project.");
  }
  const check = 'p=$1; while :; do [ ! -L "$p" ] || exit 2; case "$p" in */*) p=${p%/*} ;; *) break ;; esac; done; [ -e "$1" ] || exit 3; [ -f "$1" ] || exit 4';
  const result = await exec("sh", ["-c", check, "workbench", path], { cwd, on });
  if (result.code === 2) throw new Error("Symbolic links cannot be previewed.");
  if (result.code === 3) throw new Error("This file is absent from the working tree.");
  if (result.code !== 0) throw new Error(result.stderr || "Only regular files have a preview.");
  return cwd.replace(/\/$/, "") + "/" + path;
}
