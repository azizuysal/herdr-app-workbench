import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, Scrollbar, VirtualListScrollHandle, v_virtual_list } from "gpui-base";
import { checking, exec, focused, home, layout, nextCommand, openOverlay, props, run, setShared, shared, spaces, theme, watchFolder, window } from "herdr";
import { changeRows, snapshot, visibleFileRows } from "./project.js";
import { button, diffModes, Viewer } from "./viewer.js";

const MOD = "herdr-app-workbench";
const empty = () => ({ rows: [], changes: new Map(), errors: [] });
const keys = { up: "previous", down: "next", enter: "open", right: "expand", left: "collapse", r: "refresh" };

function node(tree, id) {
  if (tree?.id === id) return tree;
  for (const child of tree?.children || []) {
    const found = node(child, id);
    if (found) return found;
  }
}

function color(xy, t) {
  if (xy === "AA" || xy === "DD" || xy?.includes("U")) return t.ansi1;
  if (xy === "??" || xy?.includes("A")) return t.ansi2;
  if (xy?.includes("D") || xy?.includes("U")) return t.ansi1;
  return xy?.includes("R") ? t.ansi6 : t.ansi3;
}

function location(p) {
  if (window()?.platform === "windows") return { message: "Workbench requires macOS or Linux." };
  if (p.folder) return { cwd: p.folder };
  const f = focused(), space = spaces().find(s => s.id === f?.space);
  if (space?.machine || f?.terminal?.includes("/")) return { message: "Select a local project to browse its files." };
  const cwd = f?.cwd || space?.folder;
  return cwd ? { cwd } : { message: "Select a project to browse its files." };
}

export default class Workbench extends View {
  init(_props, cx) {
    this.p = props() || {};
    this.role = this.p.role || "tree";
    this.handle = cx.focus_handle();
    if (this.role === "preview") {
      this.viewer = new Viewer(this.p);
      if (!checking()) this.viewer.load(this.p.mode || "file", cx);
    } else if (this.role === "tree") {
      this.mode = "tree";
      this.model = empty();
      this.fileRows = [];
      this.expanded = new Set();
      this.changeLayout = localStorage.getItem("changeLayout") === "tree" ? "tree" : "flat";
      this.collapsedChanges = new Set();
      this.scroll = VirtualListScrollHandle.new();
      this.dirty = new Set();
      if (!checking()) cx.timer.every(1500, cx => this.tick(cx));
    }
    if (!checking()) cx.spawn(async cx => {
      for (;;) this.command(await nextCommand(), cx);
    });
  }

  visible() {
    if (!this.p.integrated) return true;
    const tree = layout();
    return !node(tree, "panel")?.hidden && node(tree, "panel-body")?.active === MOD;
  }

  sync(cx) {
    const { cwd, message } = location(this.p);
    this.contextMessage = message;
    if (this.cwd === cwd) return;
    this.stopWatch();
    this.cwd = cwd;
    this.job = null;
    this.model = empty();
    this.fileRows = [];
    this.changedRows = [];
    this.expanded.clear();
    this.collapsedChanges.clear();
    this.dirty.clear();
    this.full = true;
    this.selected = null;
    this.error = "";
    this.updated = 0;
    if (cwd) this.refresh(cx);
  }

  stopWatch() {
    const watch = this.watch;
    this.watch = null;
    watch?.cancel();
  }

  startWatch(cx) {
    const cwd = this.cwd;
    if (this.watch || this.watchFailed === cwd || cwd === "/" || cwd === home()) return;
    cx.spawn(async cx => {
      try {
        for (;;) {
          if (this.cwd !== cwd || !this.visible()) break;
          const watch = watchFolder(cwd);
          this.watch = watch;
          const paths = await watch;
          if (this.watch !== watch) return;
          this.watch = null;
          for (const path of paths) this.dirty.add(path);
        }
      } catch {
        // Systems that cannot register a recursive watch use the timed refresh.
        if (this.cwd === cwd) { this.watch = null; this.watchFailed = cwd; }
      }
    });
  }

  tick(cx) {
    if (!this.visible()) { this.stopWatch(); return; }
    this.sync(cx);
    if (!this.cwd || this.job) return;
    if (Date.now() - this.updated > (this.watch ? 60000 : 12000)) this.full = true;
    if (this.full || this.dirty.size) this.refresh(cx);
  }

  refresh(cx) {
    if (!this.cwd || this.job) return;
    const cwd = this.cwd, job = {};
    this.job = job;
    const dirty = this.full ? undefined : [...this.dirty];
    this.dirty.clear();
    this.full = false;
    const expanded = new Set(this.expanded), previous = this.model;
    cx.spawn(async cx => {
      try {
        const model = await snapshot(exec, cwd, expanded, { previous, dirty });
        if (this.job !== job) return;
        this.model = model;
        this.fileRows = visibleFileRows(model.rows, this.expanded);
        if (this.mode === "changes") this.updateChangeRows();
        this.error = "";
        this.startWatch(cx);
      } catch (e) {
        if (this.job === job) this.error = String(e.message || e);
      } finally {
        if (this.job === job) {
          this.job = null;
          this.updated = Date.now();
          if (this.queued) { this.queued = false; this.refresh(cx); }
          cx.notify();
        }
      }
    });
  }

  reload(cx, full = false) {
    this.full ||= full;
    if (this.job) this.queued = true;
    else this.refresh(cx);
    cx.notify();
  }

  rows() { return this.mode === "tree" ? this.fileRows : this.changedRows || []; }

  updateChangeRows() {
    this.changedRows = changeRows(this.model.changes, this.changeLayout, this.collapsedChanges);
  }

  setChangeLayout(layout, cx) {
    if (this.mode !== "changes") return;
    this.handle.focus();
    if (layout === this.changeLayout) return;
    if (layout === "tree" && this.selected) {
      for (let i = this.selected.indexOf("/"); i >= 0; i = this.selected.indexOf("/", i + 1)) {
        this.collapsedChanges.delete(this.selected.slice(0, i + 1));
      }
    }
    this.changeLayout = layout;
    localStorage.setItem("changeLayout", layout);
    this.updateChangeRows();
    let index = this.changedRows.findIndex(r => r.path === this.selected);
    if (index < 0 && this.selected?.endsWith("/")) index = this.changedRows.findIndex(r => r.path.startsWith(this.selected));
    index = Math.max(0, index);
    this.selected = this.changedRows[index]?.path;
    if (this.selected) this.scroll.scroll_to_item(index, "center");
    cx.notify();
  }

  folderOpen(path) {
    return this.mode === "changes" ? !this.collapsedChanges.has(path) : this.expanded.has(path);
  }

  switchMode(mode, cx) {
    this.handle.focus();
    this.mode = mode;
    if (mode === "changes") this.updateChangeRows();
    this.selected = this.rows()[0]?.path;
    this.scroll.scroll_to_item(0);
    cx.notify();
  }

  activate(row, cx) {
    if (!row) return;
    this.selected = row.path;
    this.handle.focus();
    if (row.dir) {
      const changes = this.mode === "changes";
      const folders = changes ? this.collapsedChanges : this.expanded;
      if (folders.has(row.path)) folders.delete(row.path);
      else folders.add(row.path);
      if (changes) { this.updateChangeRows(); cx.notify(); }
      else {
        this.fileRows = visibleFileRows(this.model.rows, this.expanded);
        if (this.expanded.has(row.path)) this.reload(cx);
        else cx.notify();
      }
    } else {
      const change = this.model.changes.get(row.path);
      const modes = diffModes(change);
      const mode = (this.mode === "changes" || change?.xy.includes("D")) && modes.length
        ? (modes.includes("working") ? "working" : "staged") : "file";
      openOverlay({ mod: MOD, kind: "dialog", width: 0.83, height: 0.84,
        props: { role: "preview", cwd: this.cwd, path: row.path, change: change || null, mode } });
      cx.notify();
    }
  }

  toggle() {
    const root = layout(), target = node(root, "panel-body");
    // The tab bar restores only enabled panel IDs when switching spaces.
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    if (!enabled.includes(MOD)) setShared("workspace.panels", [...enabled, MOD]);
    if (target?.active === MOD && !node(root, "panel")?.hidden) run("layout.hide", { id: "panel" });
    else {
      run("layout.select", { stack: "panel-body", child: MOD });
      run("layout.show", { id: "panel" });
    }
  }

  command(action, cx) {
    if (action === "focus") { this.handle.focus(); return; }
    if (this.role === "launcher") { if (action === "toggle") this.toggle(); return; }
    if (this.viewer) {
      if (["file", "working", "staged"].includes(action)) this.viewer.load(action, cx);
      return;
    }
    if (action === "tree" || action === "changes") return this.switchMode(action, cx);
    if (action === "flat" || action === "change-tree") return this.setChangeLayout(action === "flat" ? "flat" : "tree", cx);
    if (action === "toggle-layout") return this.setChangeLayout(this.changeLayout === "flat" ? "tree" : "flat", cx);
    if (action === "refresh") return this.reload(cx, true);
    const rows = this.rows(), i = rows.findIndex(r => r.path === this.selected), row = rows[Math.max(0, i)];
    if (!row) return;
    if (action === "open" || (row.dir && ((action === "expand" && !this.folderOpen(row.path)) || (action === "collapse" && this.folderOpen(row.path))))) {
      this.activate(row, cx);
    } else if (action === "next" || action === "previous") {
      const to = Math.min(rows.length - 1, Math.max(0, i + (action === "next" ? 1 : -1)));
      this.selected = rows[to].path;
      this.scroll.scroll_to_item(to, "center");
      cx.notify();
    }
  }

  row(row, t) {
    const open = this.folderOpen(row.path), xy = row.change;
    const ink = xy ? color(xy, t) : t.foreground;
    return h_flex().id("item-" + row.path).h(28).items_center().pl(9 + row.depth * 14).pr(9).gap(6).rounded(5)
      .cursor_pointer().when(this.selected === row.path, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .child(row.dir ? svg("mods/files/chevron-" + (open ? "down" : "right") + ".svg").size(11).text_color(t.dim) : div().w(11))
      .child(svg("mods/files/" + (row.dir ? "folder" : "file") + ".svg").size(14).flex_none().text_color(row.dir ? t.ansi4 : t.muted))
      .child(div().flex_1().min_w(0).truncate().text_color(ink).child(row.name))
      .when(row.dir && row.dirty, el => el.child(div().size(6).rounded(3).bg(t.ansi3)))
      .when(!row.dir && !!xy, el => el.child(div().px(4).rounded(3).bg(t.raised).font_family("monospace").text_size(11)
        .text_color(ink).child(xy.replaceAll(" ", "·"))));
  }

  layoutButton(layout, label, t) {
    const active = this.changeLayout === layout;
    const icon = svg(`mods/${MOD}/layout-${layout}.svg`).size(16);
    return button("layout-" + layout, icon, active, (_e, cx) => this.setChangeLayout(layout, cx), t)
      .w(26).px(0).justify_center().role("tab").aria_selected(active)
      .accessibility_label(label).tooltip(label + " (V)");
  }

  render(cx) {
    const t = theme();
    if (this.role === "launcher") {
      const tree = layout(), active = node(tree, "panel-body")?.active === MOD && !node(tree, "panel")?.hidden;
      return h_flex().size_full().items_center().justify_center().bg(t.chrome)
        .child(button("workbench-toggle", "Workbench", active, () => this.toggle(), t));
    }
    if (this.viewer) return this.viewer.render(t);
    if (!checking() && this.visible()) this.sync(cx);
    const rows = this.rows(), n = this.model.changes.size;
    const root = (this.cwd || "").split("/").filter(Boolean).pop() || this.cwd;
    const error = this.error || this.model.errors?.join("\n");
    return v_flex().size_full().min_h(0).min_w(0).rounded(9).overflow_hidden().bg(t.background).text_color(t.foreground)
      .border_1().border_color(t.border).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => {
        const action = this.mode === "changes" && e.key === "v" ? "toggle-layout" : keys[e.key];
        if (action && !e.modifiers.control && !e.modifiers.platform) { this.command(action, cx); cx.stop_propagation(); }
      })
      .child(h_flex().h(42).px(12).gap(8).items_center().flex_none().bg(t.chrome).border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Workbench"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).text_size(12).child(root || "")))
      .child(h_flex().flex_wrap().flex_none().px(8).py(6).gap(4).items_center().justify_between()
        .child(h_flex().gap(4).flex_none()
          .child(button("tree", "Files", this.mode === "tree", (_e, cx) => this.switchMode("tree", cx), t))
          .child(button("changes", "Changes " + n, this.mode === "changes", (_e, cx) => this.switchMode("changes", cx), t)))
        .when(this.mode === "changes", el => el.child(h_flex().gap(2).flex_none().role("tab_list").accessibility_label("Changes layout")
          .child(this.layoutButton("flat", "Flat view", t))
          .child(this.layoutButton("tree", "Tree view", t)))))
      .when(!!error, el => el.child(div().px(12).py(5).text_color(t.blocked).text_size(11).child(error)))
      .child(div().id("wb-viewport").relative().flex_1().min_h(0).overflow_hidden()
        .on_size_change((size, cx) => {
          if (size.height !== this.listHeight) { this.listHeight = size.height; cx.notify(); }
        })
        .when(rows.length > 0, el => el
          .child(v_virtual_list("wb-rows", rows.length, 28, i => rows[i].path,
            range => rows.slice(range.start, range.end).map(r => this.row(r, t))).w_full().h(this.listHeight || 1).track_scroll(this.scroll)
            .on_item_click((path, cx) => this.activate(this.rows().find(row => row.path === path), cx)))
          .child(Scrollbar.vertical("wb-rows").viewport_from_layout().absolute().inset_0()))
        .when(!rows.length, el => el.child(div().p(12).text_color(t.muted).child(this.contextMessage ||
          (this.job ? "Loading…" : this.mode === "changes" ? "No changes to show" : "No files to show")))))
      .when(this.model.limited, el => el.child(div().px(10).py(4).text_size(11).text_color(t.muted).child("Showing a limited file tree")))
      .when(n > 0, el => el.child(div().px(12).py(6).text_size(11).text_color(t.muted).border_t(1).border_color(t.border).child("Git status   Index / Working tree")));
  }

  close() { this.stopWatch(); this.job = null; this.scroll?.release(); this.viewer?.close(); }
}
