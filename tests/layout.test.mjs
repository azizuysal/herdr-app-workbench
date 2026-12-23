import { test } from "node:test";
import assert from "node:assert/strict";
import { withWorkbench, withWorkbenchButton } from "../sidebar-layout.mjs";

const id = "herdr-app-workbench";
const tabs = { id: "tabs", type: "block", size: { px: 42 }, window_drag: true, content: { mod: "custom-tabs" } };
const stack = { id: "panel-body", type: "stack", active: "changes", children: ["files", "changes", "usage"].map(id => ({ id, type: "block", content: { mod: id } })) };

test("integrates the sidebar with a single tab bar and preserves existing panels", () => {
  const next = withWorkbench({ id: "work", children: [tabs, stack] }, "personal-tabs");
  assert.deepEqual(next.children[0], { ...tabs, content: { mod: "personal-tabs" } });
  assert.deepEqual(next.children[1].children.slice(0, 3), stack.children);
  assert.equal(next.children[1].active, "changes");
  assert.equal(next.children[1].children[3].content.mod, id);
  assert.deepEqual(withWorkbench(next), next);
  assert.throws(() => withWorkbench({ id: "root" }), /layout/);
});

test("moves an existing detached launcher back into the tab bar without duplicating the panel", () => {
  const { size, window_drag, ...bar } = tabs;
  const wrapper = { id: "workbench-toolbar", type: "row", size, window_drag, children: [bar, { id: "workbench-button", type: "block", content: { mod: id, props: { role: "launcher" } } }] };
  const existing = withWorkbench({ id: "work", children: [tabs, stack] });
  assert.deepEqual(withWorkbench({ ...existing, children: [wrapper, existing.children[1]] }), existing);
});

test("the tab bar renders Workbench before Files only when its panel is available", () => {
  const source = [
    'return function render(body, space, panel, enabled, row, panelButton) {',
    '    this.syncPanel(space, panel, body, enabled);',
    '    return row',
    '      .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "file.svg")))',
    '      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "changes.svg")));',
    '}'
  ].join('\n');
  const patched = withWorkbenchButton(source);
  const render = new Function(patched)();
  let available;
  const row = { buttons: [], when(show, f) { return show ? f(this) : this; }, child(item) { this.buttons.push(item); return this; } };
  function draw(installed) {
    row.buttons = [];
    render.call({ syncPanel(_s, _p, _b, ids) { available = ids; } }, { children: installed ? [{ id }] : [] }, {}, {}, ["files", "changes"], row,
      (panel, label) => ({ panel, label }));
  }
  draw(true);
  assert.deepEqual(row.buttons.map(b => b.label), ["Workbench", "Files", "Changes"]);
  assert.ok(available.includes(id));
  assert.equal(row.buttons[0].panel, id);
  draw(false);
  assert.deepEqual(row.buttons.map(b => b.label), ["Files", "Changes"]);
  assert.deepEqual(withWorkbenchButton(patched), patched);
});
