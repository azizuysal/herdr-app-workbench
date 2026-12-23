# Herdr App Workbench

A right sidebar shows the focused local project as a Git-decorated file tree. Its Changes tab offers a flat path list and a collapsible tree of changed files. Selecting a file opens a read-only viewer with separate file and diff views.

![Workbench and file viewer](preview.png)

## What you see

The 320-pixel sidebar shows the Workbench title and folder name above the Files and Changes tabs. The tree has disclosure arrows, file and folder icons, a dot for changed folders and two-character Git badges. The viewer opens over the current layout and shows the selected path and its available File, Staged diff and Working diff controls. Use the active Herdr theme.

## How it behaves

Click a folder to expand it. Click a file in Files to read it, or a file in Changes to see its diff. Choose the list or tree icon in the Changes toolbar, or press `v`. The selected file stays in view when switching layouts. Deleted files open on the diff. Up and Down move the selection, Left and Right collapse or expand a folder, and Enter activates it. Close the viewer with Escape or Close. The tree updates automatically after edits. Press `r` for an immediate rescan. On macOS, PDFs and supported images can open in Preview.

## Built from

Use one mod with right placement. The tree role lists the focused local folder, or a folder supplied in props. The preview role displays a file from its originating project using a native read-only editor. For a toolbar integration, add Workbench to the panel stack and draw its button inside a personal tab bar before Files, using the same panel control and the layers icon. Use Herdr’s focus, spaces, theme, file reader, folder watcher, process execution and overlay APIs. Reuse the installed Files mod’s file, folder and chevron icons. Run local shell and Git commands with path arguments, and call macOS Preview only when the user requests it.

## Limits

List up to 2,000 entries per directory and 5,000 visible tree rows. Discover repositories in visible directories and include missing tracked paths from Git. Preserve index and working-tree status, including for a partially staged file. Check that a selection is a regular file before reading it. The UTF-8 file reader accepts up to 1 MiB. Bound the displayed text at 400,000 characters.

## Verification

The native mod check passes. In a sample repository, a collapsed folder shows its change marker, a partially staged file shows MM, and its File, Staged diff and Working diff views display the three corresponding results. The optional Workbench button opens and closes its sidebar independently of the built-in panels.
