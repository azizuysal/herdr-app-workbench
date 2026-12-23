import { div } from "gpui-kit";
import { Editor, EditorState, h_flex, v_flex } from "gpui-base";
import { closeOverlay, exec, readTextFile, settings, theme, window } from "herdr";
import { regularFile } from "./files.js";
import { previewDiff } from "./git.js";

const languages = { ts: "js", tsx: "js", jsx: "js", mjs: "js", cjs: "js", md: "markdown", yml: "yaml", rs: "rust", py: "python" };

export function button(id, label, active, handler, t) {
  return h_flex().id(id).h(26).px(9).items_center().flex_none().rounded(5).text_size(12)
    .bg(active ? t.selected : t.chrome).text_color(active ? t.foreground : t.muted)
    .cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(handler).child(label);
}

export function diffModes(change) {
  if (!change) return [];
  const xy = change.xy;
  if (xy === "??" || xy.includes("U") || xy === "AA" || xy === "DD") return ["working"];
  return [xy[0] !== " " && "staged", xy[1] !== " " && "working"].filter(Boolean);
}

async function fileText(cwd, path) {
  const text = await readTextFile(await regularFile(exec, cwd, path));
  if (text === null) throw new Error("The file is no longer available.");
  if (text.includes("\0")) throw new Error("Binary file. A text preview is unavailable.");
  return text;
}

export class Viewer {
  constructor(props) {
    this.props = props;
    this.modes = diffModes(props.change);
    this.visual = /\.(pdf|png|jpe?g|heic|gif|tiff?|webp|bmp)$/i.test(props.path) && window()?.platform === "macos";
    this.request = 0;
  }

  load(mode, cx) {
    if (mode !== "file" && !this.modes.includes(mode)) return;
    const { cwd, path, change } = this.props;
    const request = ++this.request;
    this.mode = mode;
    this.disposeEditor();
    this.message = "Loading…";
    cx.notify();
    cx.spawn(async cx => {
      try {
        if (this.visual && mode === "file") {
          await regularFile(exec, cwd, path);
          if (request === this.request) this.message = "Open this document in macOS Preview.";
          return;
        }
        const text = mode === "file" ? await fileText(cwd, path) : await previewDiff(exec, change.repo, null, change, mode);
        if (request !== this.request) return;
        if (!text.length) { this.message = mode === "file" ? "Empty file" : "No differences"; return; }
        const t = theme(), ext = path.split(".").pop().toLowerCase();
        this.editor = EditorState.new({
          readonly: true, language: mode === "file" ? languages[ext] || ext : "diff",
          value: text.slice(0, 400000), font_family: settings().font_family, font_size: 13,
          line_numbers: mode === "file", soft_wrap: true,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1 }
        });
        this.message = text.length > 400000 ? "Showing the first 400,000 characters" : "";
      } catch (e) {
        if (request === this.request) this.message = String(e.message || e);
      } finally { cx.notify(); }
    });
  }

  disposeEditor() { this.editor?.release(); this.editor = null; }

  close() { ++this.request; this.disposeEditor(); }

  openVisual(cx) {
    const { cwd, path } = this.props;
    cx.spawn(async cx => {
      try {
        const file = await regularFile(exec, cwd, path);
        const r = await exec("/usr/bin/open", ["-b", "com.apple.Preview", file], { cwd });
        if (r.code !== 0) throw new Error(r.stderr || "Could not open Preview.");
      } catch (e) { this.message = String(e.message || e); cx.notify(); }
    });
  }

  render(t) {
    const labels = { file: "File", working: "Working diff", staged: "Staged diff" };
    const path = this.props.path, name = path.split("/").pop();
    return v_flex().size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .child(h_flex().h(49).px(16).gap(12).flex_none().items_center().bg(t.chrome)
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(name))
        .children(["file", ...this.modes].map(mode => button("preview-" + mode, labels[mode], this.mode === mode, (_e, cx) => this.load(mode, cx), t)))
        .when(!!this.props.overlay, el => el.child(button("preview-close", "Close", false, () => closeOverlay(this.props.overlay), t))))
      .child(div().px(16).py(7).text_size(12).text_color(t.muted).truncate().border_b(1).border_color(t.border).child(path))
      .when(!!this.editor, el => el.child(Editor.new(this.editor).flex_1().min_h(0)))
      .when(this.visual && this.mode === "file", el => el.child(h_flex().px(16).pt(12)
        .child(button("open-preview", "Open in Preview", false, (_e, cx) => this.openVisual(cx), t))))
      .when(!!this.message, el => el.child(div().p(16).text_size(13).text_color(t.muted).child(this.message)));
  }
}
