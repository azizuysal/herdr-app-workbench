# Herdr App Workbench

A standalone sidebar mod for the Herdr desktop app. Browse the focused local project, see Git changes in the file tree, and open a file or diff in a large read-only viewer.

![Workbench file viewer and Git-decorated file tree](preview.png)

## Install

Use Herdr on macOS or Linux with Git and a POSIX shell. The native mod was tested on macOS with Herdr 0.1.16. Run the installer from the downloaded project.

```sh
./install.sh
```

Herdr docks Workbench on the right when it first discovers the mod. The installer copies the mod to `~/.config/herdr-app/mods/herdr-app-workbench`. Set `HERDR_APP_HOME` to install in another Herdr home. Installation runs locally and reports an existing destination before copying files.

### Workbench toolbar button

The optional layout helper adds **Workbench** inside a personal tab bar, immediately before **Files**. It uses the bar’s panel button and opens the same right sidebar as Files and Changes. With Node.js 22 or newer, create a personal copy of the main tab bar and select the integrated layout.

```sh
app_dir=${HERDR_APP_HOME:-"$HOME/.config/herdr-app"}
herdr-app do mod.clone --name tabs --as workbench-tabs
(set -C; node sidebar-layout.mjs "$app_dir/layouts/main.json" --tabs workbench-tabs > "$app_dir/layouts/workbench.json")
herdr-app do layout.switch --name workbench
```

For an existing personal layout, pass its layout JSON as input and its personal tab bar mod name after `--tabs`. The helper updates that mod’s panel controls and writes the integrated layout JSON to standard output. Workbench appears in layouts that contain its panel.

## Browse and review

- **Files** shows the focused folder. Expand a folder to see its contents. A dot on a folder marks changes below it. Git badges use two positions for the index and working tree. For example, `M·` means staged, `·M` means modified on disk, `MM` means both, and `??` means untracked.
- **Changes** shows only paths with Git changes, including deleted files. Use the list icon for full paths or the tree icon for collapsible folders. Press `v` to switch layouts and keep the selected file. Workbench remembers your layout and discovers nested repositories and linked worktrees in the directories you browse.
- Select a file to read its working copy. Choose **Staged diff** to compare the index with the last commit or **Working diff** to compare the working tree with the index. Selecting a path in Changes opens its available diff first. Escape or **Close** dismisses the viewer.
- Use the arrow keys and Enter when the sidebar has focus. The tree updates automatically after edits. Press `r` for an immediate rescan.
- Text previews use Herdr’s UTF-8 reader with a 1 MiB input limit and display up to 400,000 characters. On macOS, PDFs and common image formats have an **Open in Preview** button. Symbolic links and special files are listed as leaves.
- Workbench reads local directories and runs Git status and diff. It disables external diff and text conversion, clean-filter programs, fsmonitor, and lazy Git fetches. A repository error appears in the sidebar.

## Verify and distribute

```sh
npm test
herdr-app check mods/herdr-app-workbench
```

The project includes the native mod, its gallery recipe, and a preview captured with a sample project. A public GitHub repository with the `herdr-mod` topic is eligible for the Herdr community gallery. [Herdr gallery submission guide](https://herdr.dev/gallery/)
