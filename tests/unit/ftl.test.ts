import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_MESSAGE_IDS, EN_MESSAGES, ZH_MESSAGES } from "../../src/locale/messages";

function parseFtl(locale: string): Map<string, string> {
  const file = path.resolve(process.cwd(), "addon", "locale", locale, "grouptab.ftl");
  const text = readFileSync(file, "utf8");
  const entries = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) {
      continue;
    }
    const match = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(line);
    if (match) {
      entries.set(match[1]!, match[2]!);
    }
  }
  return entries;
}

describe("plugin FTL files stay in sync with messages.ts", () => {
  it("en-US has exactly the message ids and values of EN_MESSAGES", () => {
    const ftl = parseFtl("en-US");
    expect([...ftl.keys()].sort()).toEqual([...ALL_MESSAGE_IDS].sort());
    for (const id of ALL_MESSAGE_IDS) {
      expect(ftl.get(id)).toBe(EN_MESSAGES[id]);
    }
  });

  it("zh-CN has exactly the message ids of ALL_MESSAGE_IDS", () => {
    const ftl = parseFtl("zh-CN");
    expect([...ftl.keys()].sort()).toEqual([...ALL_MESSAGE_IDS].sort());
    for (const id of ALL_MESSAGE_IDS) {
      expect(ftl.get(id)).toBe(ZH_MESSAGES[id]);
    }
  });

  it("every FTL message id used by features exists in messages.ts", () => {
    const known = new Set<string>(ALL_MESSAGE_IDS);
    const files = [
      "src/features/groups-core/index.ts",
      "src/features/group-collapse/index.ts",
      "src/features/group-lock/index.ts",
      "src/features/tab-menu/index.ts",
      "src/features/tab-menu/service.ts",
      "src/features/recovery-center/index.ts",
      "src/features/recovery-center/service.ts",
      "src/features/workspaces/index.ts",
      "src/features/workspaces/service.ts",
      "src/features/reading-queue/index.ts",
      "src/features/reading-queue/service.ts",
      "src/features/group-sort/index.ts",
      "src/features/group-sort/service.ts",
      "src/features/duplicate-tabs/index.ts",
      "src/features/duplicate-tabs/service.ts",
      "src/features/batch-open/index.ts",
      "src/features/batch-open/service.ts",
      "src/features/quick-switcher/index.ts",
      "src/features/quick-switcher/palette.ts",
      "src/features/group-hotkeys/index.ts",
      "src/features/rules/index.ts",
      "src/features/rules/service.ts",
      "src/features/organize-wizard/index.ts",
      "src/features/organize-wizard/service.ts",
      "src/features/focus-mode/index.ts",
      "src/features/focus-mode/service.ts",
      "src/features/group-notes/index.ts",
      "src/features/group-notes/service.ts",
      "src/features/collection-sync/index.ts",
      "src/features/collection-sync/service.ts",
      "src/features/diagnostics/index.ts",
      "src/features/core-ui/index.ts",
      "src/features/settings-pane/index.ts",
      "src/kernel/preferences-bridge.ts",
      "src/ui/panel/group-panel.ts",
      "src/ui/tabbar/group-layer.ts",
      "src/ui/tabbar/tab-selection.ts",
      "src/ui/hub/hub-dialog.ts",
      "src/ui/preview/tab-preview.ts",
    ];
    // DOM element ids and Zotero.MenuManager menu ids share the grouptab-
    // prefix but are not message ids.
    const domIds = new Set([
      "grouptab-panel",
      "grouptab-launcher",
      "grouptab-toast",
      "grouptab-root",
      "grouptab-overlay-layout",
      "grouptab-chip-reserve",
      "grouptab-context-menu",
      "grouptab-ui-style",
      "grouptab-tab-menu",
      "grouptab-hub",
      "grouptab-tab-preview",
      "grouptab-tab-preview-large",
      // Export file kind markers, not message ids.
      "grouptab-workspace",
      "grouptab-shared-workspace",
      "grouptab-rules",
    ]);
    const missing: string[] = [];
    for (const file of files) {
      const text = readFileSync(path.resolve(process.cwd(), file), "utf8");
      for (const match of text.matchAll(/["'`](grouptab-[a-z0-9-]+)["'`]/g)) {
        const id = match[1]!;
        // Dynamic ids like grouptab-collapse-mode-${mode} are checked via prefixes.
        if (id.endsWith("-") || domIds.has(id)) {
          continue;
        }
        if (!known.has(id)) {
          missing.push(`${file}: ${id}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
