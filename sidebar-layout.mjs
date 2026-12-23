import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const mod = "herdr-app-workbench";

function find(node, id) {
  if (node.id === id) return node;
  for (const child of node.children || []) {
    const match = find(child, id);
    if (match) return match;
  }
}

export function withWorkbench(input, tabsMod) {
  const root = structuredClone(input);
  const work = find(root, "work"), stack = find(root, "panel-body");
  const at = work?.children?.findIndex(n => n.id === "tabs" || n.id === "workbench-toolbar");
  if (stack?.type !== "stack" || !Number.isInteger(at) || at < 0) {
    throw new Error("This layout needs a tabs block under work and a panel-body stack.");
  }
  let tabs = work.children[at];
  if (tabs.id === "workbench-toolbar") {
    const [bar, launcher] = tabs.children || [];
    if (bar?.id !== "tabs" || launcher?.id !== "workbench-button" || launcher.content?.mod !== mod || tabs.children.length !== 2) {
      throw new Error("The custom toolbar contains other controls. Keep those controls when moving Workbench into the tab bar.");
    }
    const { children, ...wrapper } = tabs;
    tabs = work.children[at] = { ...wrapper, ...bar };
  }
  if (!tabs.content?.mod) throw new Error("The tabs block needs a tab bar mod.");
  if (tabsMod) tabs.content.mod = tabsMod;
  root.children = root.children.filter(item => !(item.type === "block" && item.content?.mod === mod && !item.content.props));
  if (!stack.children.some(n => n.id === mod)) {
    stack.children.push({ id: mod, type: "block", content: { mod, props: { integrated: true } } });
  }
  return root;
}

export function withWorkbenchButton(source) {
  const sync = "    this.syncPanel(space, panel, body, enabled);";
  const files = '      .when(enabled.includes("files"),';
  const button = '      .when(hasWorkbench, el => el.child(panelButton("herdr-app-workbench", "Workbench", "mods/workspace-chrome/layers.svg")))';
  if (source.includes(button)) return source;
  if (source.split(sync).length !== 2 || source.split(files).length !== 2) {
    throw new Error("This tab bar uses a different panel renderer. Add Workbench to its panel controls manually.");
  }
  return source.replace(sync, [
    '    const hasWorkbench = body?.children?.some(n => n.id === "herdr-app-workbench");',
    '    this.syncPanel(space, panel, body, hasWorkbench ? [...enabled, "herdr-app-workbench"] : enabled);'
  ].join("\n")).replace(files, button + "\n" + files);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, option, tabsMod] = process.argv.slice(2);
  if (process.argv.length !== 5 || option !== "--tabs" || !/^[\w-]+$/.test(tabsMod)) {
    throw new Error("Usage: node sidebar-layout.mjs LAYOUT.json --tabs PERSONAL_TAB_BAR_MOD");
  }
  const app = process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app");
  const installed = JSON.parse(readFileSync(join(app, "installed.json"), "utf8"));
  if (Object.hasOwn(installed, tabsMod)) throw new Error("Duplicate the shipped tab bar with mod.clone and pass the personal copy.");
  const layout = withWorkbench(JSON.parse(readFileSync(file, "utf8")), tabsMod);
  const script = join(app, "mods", tabsMod, "main.js");
  const source = readFileSync(script, "utf8"), updated = withWorkbenchButton(source);
  if (updated !== source) {
    const temp = script + "." + process.pid + ".tmp";
    writeFileSync(temp, updated, { flag: "wx" });
    renameSync(temp, script);
  }
  process.stdout.write(JSON.stringify(layout, null, 2) + "\n");
}
