import { describe, expect, it, vi } from "vitest";
import { SelectionStore } from "../../src/core/selection";
import { PreferencesBridge } from "../../src/kernel/preferences-bridge";
import { L10nService } from "../../src/kernel/l10n";
import { StateStore } from "../../src/kernel/state-store";
import { EventBus } from "../../src/kernel/event-bus";
import { createTestLogger, MemoryPersistence, MemoryPrefs } from "../helpers/fakes";
import { UI_CSS } from "../../src/ui/styles/styles";

describe("SelectionStore", () => {
  it("tracks per-window selections, toggles, prunes and notifies", () => {
    const store = new SelectionStore();
    const events: Array<{ windowId: string; tabIds: string[] }> = [];
    const sub = store.subscribe((change) => events.push(change));

    store.set("w1", ["t1", "t2", "t2", ""]);
    expect(store.get("w1")).toEqual(["t1", "t2"]);
    expect(store.isSelected("w1", "t2")).toBe(true);
    expect(store.get("w2")).toEqual([]);

    store.toggle("w1", "t2");
    expect(store.get("w1")).toEqual(["t1"]);
    store.toggle("w1", "t3");
    expect(store.get("w1")).toEqual(["t1", "t3"]);

    store.set("w2", ["a"]);
    expect(store.get("w2")).toEqual(["a"]);

    store.prune("w1", ["t3"]);
    expect(store.get("w1")).toEqual(["t3"]);
    store.prune("w1", ["t3"]);
    expect(events.filter((e) => e.windowId === "w1").length).toBeGreaterThanOrEqual(4);

    store.clearAll();
    expect(store.get("w1")).toEqual([]);
    expect(store.get("w2")).toEqual([]);
    sub.dispose();
    const before = events.length;
    store.set("w1", ["t9"]);
    expect(events.length).toBe(before);
  });
});

describe("Group tab overlay CSS", () => {
  it("opts the group chip out of the native window-drag region", () => {
    // The native tab bar is a drag region. On Windows, a real mouse click on
    // an overlay without no-drag is classified as HTCAPTION and never reaches
    // the page (synthetic element.click() tests bypass that OS hit-testing).
    const baseRule = UI_CSS.match(/\.gt-chip\s*\{[^}]*\}/);
    expect(baseRule?.[0]).toMatch(/-moz-window-dragging:\s*no-drag/);
    expect(UI_CSS).toMatch(/\.gt-chip \*\s*\{[^}]*-moz-window-dragging:\s*no-drag/);
  });
});

describe("PreferencesBridge", () => {
  async function setup() {
    const prefs = new MemoryPrefs();
    const events = new EventBus();
    const logger = createTestLogger();
    const stateStore = new StateStore({
      persistence: new MemoryPersistence(),
      logger: logger.child("state"),
      events,
      debounceMs: 0,
      retryDelaysMs: [],
    });
    await stateStore.load();
    const l10n = new L10nService("en-US");
    const setEnabled = vi.fn(async () => true);
    const modules = [
      {
        id: "group-collapse",
        name: "Group Collapse",
        version: "0.1.0",
        enabledByDefault: true,
        settings: [
          {
            key: "mode",
            type: "enum",
            default: "auto",
            label: "grouptab-collapse-mode",
            options: [
              { value: "auto", label: "grouptab-collapse-mode-auto" },
              { value: "off", label: "grouptab-collapse-mode-off" },
            ],
          },
        ],
      },
      {
        id: "group-hotkeys",
        name: "Group Hotkeys",
        version: "0.1.0",
        enabledByDefault: true,
        settings: [
          { key: "enabled", type: "boolean", default: true, label: "grouptab-hotkeys-enabled" },
          {
            key: "paletteEnabled",
            type: "boolean",
            default: true,
            label: "grouptab-hotkeys-palette-enabled",
          },
        ],
      },
      {
        id: "batch-open",
        name: "Batch Open",
        version: "0.1.0",
        enabledByDefault: true,
        settings: [
          {
            key: "confirmThreshold",
            type: "number",
            default: 20,
            label: "grouptab-batch-confirm-title",
          },
        ],
      },
      {
        id: "core-ui",
        name: "Workspace UI",
        version: "0.1.0",
        enabledByDefault: true,
        protected: true,
      },
    ];
    const states = [
      {
        id: "group-collapse",
        name: "Group Collapse",
        version: "0.1.0",
        status: "active" as const,
        protected: false,
        enabledByDefault: true,
        requires: [],
      },
      {
        id: "group-hotkeys",
        name: "Group Hotkeys",
        version: "0.1.0",
        status: "disabled" as const,
        protected: false,
        enabledByDefault: true,
        requires: [],
      },
      {
        id: "batch-open",
        name: "Batch Open",
        version: "0.1.0",
        status: "active" as const,
        protected: false,
        enabledByDefault: true,
        requires: [],
      },
      {
        id: "core-ui",
        name: "Workspace UI",
        version: "0.1.0",
        status: "active" as const,
        protected: true,
        enabledByDefault: true,
        requires: [],
      },
    ];
    const manager = {
      states: () => states,
      modulesList: modules,
      getContext: (id: string) =>
        id === "group-collapse"
          ? {
              settings: {
                get: (key: string) => (key === "mode" ? "native" : undefined),
                set: vi.fn(),
              },
            }
          : undefined,
      setEnabled,
    };
    const execute = vi.fn(async () => ({ ok: true, value: { path: "/data/diag.json" } }));
    const changed = vi.fn();
    const bridge = new PreferencesBridge({
      appInfo: {
        id: "grouptab@test",
        version: "0.1.0",
        zoteroVersion: "10.0.11",
        locale: "en-US",
        baseDir: "/data/group-tab",
        logDir: "/data/group-tab/logs",
      },
      featureManager: manager as any,
      stateStore,
      prefs,
      l10n,
      logger: logger.child("preferences"),
      execute,
      onChanged: changed,
    });
    return { bridge, stateStore, prefs, setEnabled, execute, changed };
  }

  it("builds a localized settings model from feature modules", async () => {
    const { bridge } = await setup();
    const model = bridge.getModel();
    expect(model.sections.map((section) => section.id)).toEqual([
      "general",
      "modules",
      "diagnostics",
      "about",
    ]);
    const general = model.sections.find((section) => section.id === "general")!;
    expect(general.fields?.find((field) => field.key === "previewEnabled")?.value).toBe(true);
    expect(
      general.fields?.find((field) => field.key === "panelDock")?.options?.map((o) => o.value),
    ).toEqual(["left", "right", "bottom"]);

    const modules = model.sections.find((section) => section.id === "modules")!;
    const collapse = modules.features!.find((feature) => feature.id === "group-collapse")!;
    expect(collapse.enabled).toBe(true);
    expect(collapse.settings[0]).toMatchObject({ key: "mode", value: "native" });
    expect(collapse.settings[0]!.options?.[0]!.label).toBe("Auto (native, fall back to panel)");

    const hotkeys = modules.features!.find((feature) => feature.id === "group-hotkeys")!;
    // The implicit `enabled` module switch is not duplicated as a feature setting.
    expect(hotkeys.enabled).toBe(false);
    expect(hotkeys.settings.map((setting) => setting.key)).toEqual(["paletteEnabled"]);

    const core = modules.features!.find((feature) => feature.id === "core-ui")!;
    expect(core.canToggle).toBe(false);
    expect(core.enabled).toBe(true);

    const diagnostics = model.sections.find((section) => section.id === "diagnostics")!;
    expect(diagnostics.action).toEqual({ id: "diagnostics.export", label: "Export diagnostics" });
    expect(diagnostics.info?.some((row) => row.value === "/data/group-tab")).toBe(true);
  });

  it("applies general, feature and module setting changes", async () => {
    const { bridge, stateStore, prefs, setEnabled, execute, changed } = await setup();
    expect(bridge.setGeneral("previewEnabled", false)).toBe(true);
    expect(stateStore.peek().core.ui.previewEnabled).toBe(false);
    expect(bridge.setGeneral("panelDock", "bottom")).toBe(true);
    expect(stateStore.peek().core.ui.panelDock).toBe("bottom");
    expect(bridge.setGeneral("panelDock", "sideways")).toBe(false);
    expect(changed).toHaveBeenCalled();

    expect(await bridge.setFeatureEnabled("batch-open", false)).toBe(true);
    expect(setEnabled).toHaveBeenCalledWith("batch-open", false);

    // Disabled feature (no context): writes the pref directly with type coercion.
    expect(bridge.setFeatureSetting("batch-open", "confirmThreshold", "35")).toBe(true);
    expect(prefs.get("extensions.grouptab.features.batch-open.confirmThreshold")).toBe(35);
    expect(bridge.setFeatureSetting("batch-open", "missing", 1)).toBe(false);

    const action = await bridge.runAction("diagnostics.export", {});
    expect(execute).toHaveBeenCalledWith("diagnostics.export", {});
    expect(action.ok).toBe(true);
  });
});
