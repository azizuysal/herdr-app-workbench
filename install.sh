#!/bin/sh
set -eu

root=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
source_dir="$root/mods/herdr-app-workbench"
app_home=${HERDR_APP_HOME:-"$HOME/.config/herdr-app"}
destination="$app_home/mods/herdr-app-workbench"

for file in main.js files.js git.js project.js viewer.js mod.json; do
  if [ ! -f "$source_dir/$file" ]; then
    printf 'Missing mod file: %s\n' "$file" >&2
    exit 1
  fi
done

mkdir -p "$app_home" "$app_home/mods"
lock="$app_home/.herdr-app-workbench-install.lock"
if ! mkdir "$lock" 2>/dev/null; then
  printf 'Cannot install: another installation is in progress.\n' >&2
  exit 1
fi
stage=''
trap 'if [ -n "$stage" ]; then rm -rf "$stage"; fi; rmdir "$lock"' EXIT
trap 'exit 1' HUP INT TERM
if [ -e "$destination" ] || [ -L "$destination" ]; then
  printf 'Cannot install: %s already exists.\n' "$destination" >&2
  exit 1
fi
stage=$(mktemp -d "$app_home/.herdr-app-workbench-install.XXXXXX")
mkdir "$stage/herdr-app-workbench"
for file in main.js files.js git.js project.js viewer.js mod.json; do
  cp "$source_dir/$file" "$stage/herdr-app-workbench/"
done
for file in "$source_dir"/*.svg; do
  [ -f "$file" ] || continue
  cp "$file" "$stage/herdr-app-workbench/"
done
mv -n "$stage/herdr-app-workbench" "$destination"
if [ -e "$stage/herdr-app-workbench" ]; then
  printf 'Cannot install: %s already exists.\n' "$destination" >&2
  exit 1
fi
printf 'Installed herdr-app-workbench in %s\n' "$destination"
