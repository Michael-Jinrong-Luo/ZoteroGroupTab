import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuditLog } from "../../src/kernel/audit";
import { CommandBus } from "../../src/kernel/command-bus";
import type { UiContext } from "../../src/kernel/contracts";
import { EventBus } from "../../src/kernel/event-bus";
import { FeatureManager } from "../../src/kernel/feature-manager";
import { L10nService } from "../../src/kernel/l10n";
import { Registry } from "../../src/kernel/registry";
import { ServiceContainer } from "../../src/kernel/services";
import { StateStore } from "../../src/kernel/state-store";
import { PaletteRegistry } from "../../src/core/palette";
import { SelectionStore } from "../../src/core/selection";
import { FEATURE_MODULES } from "../../src/features/index";
import type { CollapseService } from "../../src/features/group-collapse/service";
import type { GroupArchiveService } from "../../src/features/group-archive/service";
import type { GroupsService } from "../../src/features/groups-core/types";
import { ZoteroNativeMenuAdapter } from "../../src/infrastructure/zotero/zotero-menu-adapter";
import type { Group } from "../../src/core/domain/types";
import {
  createTestLogger,
  FakeItemPort,
  FakeLibraryPort,
  FakeMenuManager,
  FakeTabPort,
  MemoryPersistence,
  MemoryPrefs,
} from "../helpers/fakes";

async function createApp() {
  const prefs = new MemoryPrefs();
  const persistence = new MemoryPersistence();
  const logger = createTestLogger();
  const events = new EventBus();
  const registry = new Registry();
  const services = new ServiceContainer();
  const stateStore = new StateStore({
    persistence,
    logger: logger.child("state"),
    events,
    debounceMs: 0,
    retryDelaysMs: [],
  });
  const tabPort = new FakeTabPort();
  const itemPort = new FakeItemPort();
  const libraryPort = new FakeLibraryPort();
  itemPort.addItem({ itemID: 100, title: "Paper A", year: 2020 });
  itemPort.addItem({ itemID: 200, title: "Note B" });
  itemPort.addItem({ itemID: 101, title: "Paper C", year: 2021 });
  const l10n = new L10nService("en-US");
  const audit = new AuditLog({ logDir: "/data/group-tab/logs", baseDir: "/data/group-tab" });
  const toast = vi.fn();
  const refresh = vi.fn();
  const commandBus = new CommandBus({
    registry,
    events,
    services,
    l10n,
    logger,
    audit,
    capabilities: tabPort.capabilities,
  });
  const ui: UiContext = {
    toast,
    execute: (id, args) => commandBus.execute(id, args as any),
    refresh,
  };
  services.provide("test", "stateStore", stateStore);
  services.provide("test", "tabPort", tabPort);
  services.provide("test", "nativeMenu", new ZoteroNativeMenuAdapter());
  services.provide("test", "itemPort", itemPort);
  services.provide("test", "libraryPort", libraryPort);
  services.provide("test", "palette", new PaletteRegistry());
  const selection = new SelectionStore();
  services.provide("test", "selection", selection);
  services.provide("test", "eventBus", events);
  services.provide("test", "registry", registry);
  services.provide("test", "services", services);
  services.provide("test", "logger", logger);
  services.provide("test", "audit", audit);
  services.provide("test", "l10n", l10n);
  services.provide("test", "ui", ui);
  services.provide("test", "capabilities", tabPort.capabilities as unknown as Record<string, unknown>);
  services.provide("test", "appInfo", {
    id: "grouptab@test",
    version: "0.1.0",
    zoteroVersion: "10.0.11",
    platformVersion: "140.0",
    locale: "en-US",
    baseDir: "/data/group-tab",
    logDir: "/data/group-tab/logs",
  });
  const manager = new FeatureManager({
    modules: FEATURE_MODULES,
    registry,
    services,
    events,
    stateStore,
    prefs,
    l10n,
    capabilities: tabPort.capabilities,
    logger,
    executeCommand: (id, args) => commandBus.execute(id, args as any),
    toast,
    refresh,
    setupTimeoutMs: 0,
  });
  services.provide("test", "features", manager);

  await stateStore.load();
  await manager.loadEnabled();

  tabPort.addWindow("w1");
  tabPort.addTab("w1", { id: "t1", type: "reader", title: "Paper A", itemID: 100 });
  tabPort.addTab("w1", { id: "t2", type: "note", title: "Note B", itemID: 200 });
  tabPort.addTab("w1", { id: "t3", type: "reader", title: "Paper C", itemID: 101 });
  await tabPort.select("w1", "t1");
  await events.emit("window:loaded", { windowId: "w1" });
  await new Promise((resolve) => setTimeout(resolve, 350));

  const exec = (id: string, args: Record<string, unknown> = {}) =>
    commandBus.execute(id, { windowId: "w1", ...args }, { windowId: "w1" });

  return {
    prefs,
    persistence,
    events,
    registry,
    services,
    stateStore,
    tabPort,
    itemPort,
    libraryPort,
    l10n,
    selection,
    manager,
    commandBus,
    toast,
    refresh,
    exec,
    groups: () => services.get<GroupsService>("groups"),
    collapse: () => services.get<CollapseService>("collapse"),
  };
}

describe("M1 features on a fake Zotero window", () => {
  it("creates groups, binds tabs, collapses natively and expands again", async () => {
    const app = await createApp();
    expect(app.manager.states().every((state) => state.status === "active")).toBe(true);

    const created = await app.exec("group.create", {});
    expect(created.ok).toBe(true);
    const group = created.value as Group;
    expect(group.name).toBe("Group 1");
    let snapshot = app.groups().getWindowSnapshot("w1");
    expect(snapshot.groups).toHaveLength(1);
    expect(snapshot.groups[0]?.members.map((m) => m.tabId)).toEqual(["t1"]);

    const bound = await app.exec("group.bindTab", { tabId: "t2", groupId: group.id });
    expect(bound.ok).toBe(true);
    expect(app.tabPort.tabsOf("w1").map((tab) => tab.id)).toEqual([
      "zotero-pane",
      "t1",
      "t2",
      "t3",
    ]);

    const collapsed = await app.exec("group.toggleCollapse", { groupId: group.id });
    expect(collapsed.value).toEqual({ collapsed: true, changed: true });
    expect(app.tabPort.hiddenOf("w1")).toEqual(["t1", "t2"]);
    expect(app.tabPort.placeholdersOf("w1")).toEqual([]);
    expect(app.collapse().isNativeCollapsed(group.id)).toBe(true);

    const expanded = await app.exec("group.toggleCollapse", { groupId: group.id });
    expect(expanded.value).toEqual({ collapsed: false, changed: true });
    expect(app.tabPort.hiddenOf("w1")).toEqual([]);
    expect(app.collapse().isNativeCollapsed(group.id)).toBe(false);
  });

  it("solo-expands one group and collapses the other expanded groups", async () => {
    const app = await createApp();
    const first = (await app.exec("group.create", { name: "First", bindActive: false })).value as Group;
    const second = (await app.exec("group.create", { name: "Second", bindActive: false })).value as Group;
    await app.exec("group.bindTab", { tabId: "t2", groupId: first.id });
    await app.exec("group.bindTab", { tabId: "t3", groupId: second.id });
    expect(app.groups().getGroup(first.id)?.collapsed).toBe(false);
    expect(app.groups().getGroup(second.id)?.collapsed).toBe(false);
    await app.exec("group.toggleCollapse", { groupId: second.id, collapsed: true });
    expect(app.groups().getGroup(second.id)?.collapsed).toBe(true);

    const solo = await app.exec("group.expandSolo", { groupId: second.id });
    expect(solo.ok).toBe(true);
    expect((solo.value as any).collapsed).toBe(1);
    expect(app.groups().getGroup(first.id)?.collapsed).toBe(true);
    expect(app.groups().getGroup(second.id)?.collapsed).toBe(false);
  });

  it("closes a group and restores tabs and bindings through undo", async () => {
    const app = await createApp();
    const group = (await app.exec("group.create", {})).value as Group;
    await app.exec("group.bindTab", { tabId: "t2", groupId: group.id });

    const closed = await app.exec("group.close", { groupId: group.id });
    expect(closed.ok).toBe(true);
    expect((closed.value as { closedTabs: number }).closedTabs).toBe(2);
    expect(app.tabPort.tabsOf("w1").map((tab) => tab.id)).toEqual(["zotero-pane", "t3"]);
    expect(app.groups().getWindowSnapshot("w1").groups[0]?.members).toHaveLength(0);

    const undone = await app.exec("group.undo", {});
    expect(undone.ok).toBe(true);
    expect((undone.value as { kind: string; restored: number }).kind).toBe("close");
    expect((undone.value as { restored: number }).restored).toBe(2);
    const snapshot = app.groups().getWindowSnapshot("w1");
    expect(snapshot.groups[0]?.members.map((m) => m.tabId).sort()).toEqual(["t1", "t2"]);
  });

  it("locks a group against close, delete, unbind and bind", async () => {
    const app = await createApp();
    const group = (await app.exec("group.create", {})).value as Group;

    expect((await app.exec("group.lock", { groupId: group.id })).ok).toBe(true);
    const closeBlocked = await app.exec("group.close", { groupId: group.id });
    expect(closeBlocked).toMatchObject({
      ok: false,
      cancelled: true,
      reason: "group is locked",
    });
    expect(app.tabPort.tabsOf("w1")).toHaveLength(4);

    const deleteBlocked = await app.exec("group.delete", { groupId: group.id });
    expect(deleteBlocked.cancelled).toBe(true);

    const unbindBlocked = await app.exec("group.unbindTab", { tabId: "t1" });
    expect(unbindBlocked.cancelled).toBe(true);

    const bindBlocked = await app.exec("group.bindTab", { tabId: "t2", groupId: group.id });
    expect(bindBlocked.cancelled).toBe(true);
    expect(app.toast).toHaveBeenCalledWith("Group is locked", "warn");

    expect((await app.exec("group.unlock", { groupId: group.id })).ok).toBe(true);
    const closed = await app.exec("group.close", { groupId: group.id });
    expect(closed.ok).toBe(true);
  });

  it("respects collapse modes panel / off and restores tabs when the feature is disabled", async () => {
    const app = await createApp();
    const group = (await app.exec("group.create", {})).value as Group;
    await app.exec("group.bindTab", { tabId: "t2", groupId: group.id });

    expect((await app.exec("collapse.setMode", { mode: "panel" })).value).toEqual({
      mode: "panel",
      effective: "panel",
    });
    const collapsed = await app.exec("group.toggleCollapse", { groupId: group.id });
    expect(collapsed.value).toEqual({ collapsed: true, changed: true });
    expect(app.tabPort.hiddenOf("w1")).toEqual([]);

    await app.exec("collapse.setMode", { mode: "auto" });
    expect(app.collapse().effectiveMode()).toBe("native");
    expect(app.tabPort.hiddenOf("w1")).toEqual(["t1", "t2"]);

    await app.exec("collapse.setMode", { mode: "off" });
    expect(app.collapse().effectiveMode()).toBe("off");
    expect(app.tabPort.hiddenOf("w1")).toEqual([]);
    const offToggle = await app.exec("group.toggleCollapse", { groupId: group.id });
    expect(offToggle.value).toEqual({ collapsed: true, changed: false });

    await app.exec("collapse.setMode", { mode: "native" });
    expect(app.tabPort.hiddenOf("w1")).toEqual(["t1", "t2"]);

    // Disabling the feature must restore hidden tabs and remove its commands.
    expect(await app.manager.disable("group-collapse")).toBe(true);
    expect(app.tabPort.hiddenOf("w1")).toEqual([]);
    expect(app.registry.has("commands", "group.toggleCollapse")).toBe(false);
    expect(await app.manager.enable("group-collapse")).toBe(true);
    expect(app.registry.has("commands", "group.toggleCollapse")).toBe(true);
    expect(app.tabPort.hiddenOf("w1")).toEqual(["t1", "t2"]);
  });

  it("disabling group-lock removes its interceptors", async () => {
    const app = await createApp();
    const group = (await app.exec("group.create", {})).value as Group;
    await app.exec("group.lock", { groupId: group.id });
    expect((await app.exec("group.delete", { groupId: group.id })).cancelled).toBe(true);

    expect(await app.manager.disable("group-lock")).toBe(true);
    expect((await app.exec("group.delete", { groupId: group.id })).ok).toBe(true);
    expect(app.groups().getGroup(group.id)).toBeUndefined();
  });

  it("exports a diagnostics bundle to the data directory", async () => {
    const app = await createApp();
    const files = new Map<string, string>();
    const g = globalThis as Record<string, any>;
    const previous = { PathUtils: g.PathUtils, IOUtils: g.IOUtils };
    g.PathUtils = { join: (...parts: string[]) => parts.join("/") };
    g.IOUtils = {
      makeDirectory: async () => undefined,
      writeUTF8: async (path: string, data: string) => {
        files.set(path, data);
      },
    };
    try {
      const result = await app.exec("diagnostics.export", {});
      expect(result.ok).toBe(true);
      const path = (result.value as { path: string }).path;
      expect(path).toMatch(/\/data\/group-tab\/diagnostics\/diagnostics-.*\.json$/);
      const bundle = JSON.parse(files.get(path) ?? "{}");
      expect(bundle.environment.zoteroVersion).toBe("10.0.11");
      expect(bundle.features.map((f: any) => f.id)).toContain("group-collapse");
      expect(bundle.state).toMatchObject({ degraded: false, groups: 0, bindings: 0 });
      expect(bundle.registry.commands).toBeGreaterThan(0);
    } finally {
      g.PathUtils = previous.PathUtils;
      g.IOUtils = previous.IOUtils;
    }
  });

  it("disables every optional feature without breaking core groups", async () => {
    const app = await createApp();
    for (const id of [
      "group-collapse",
      "group-lock",
      "tab-menu",
      "recovery-center",
      "workspaces",
      "reading-queue",
      "group-sort",
      "duplicate-tabs",
      "batch-open",
      "quick-switcher",
      "group-hotkeys",
      "diagnostics",
    ]) {
      expect(await app.manager.disable(id)).toBe(true);
    }
    const states = Object.fromEntries(app.manager.states().map((s) => [s.id, s.status]));
    expect(states["groups-core"]).toBe("active");
    expect(states["core-ui"]).toBe("active");
    expect(states["group-collapse"]).toBe("disabled");
    const created = await app.exec("group.create", {});
    expect(created.ok).toBe(true);
    const group = created.value as Group;
    expect((await app.exec("group.delete", { groupId: group.id })).ok).toBe(true);
  });
});

describe("Group archive", () => {
  it("archives a group, restores its members with the same id, then deletes permanently", async () => {
    const app = await createApp();
    const group = (await app.exec("group.create", {})).value as Group;
    await app.exec("group.bindTab", { tabId: "t2", groupId: group.id });
    const archive = app.services.get<GroupArchiveService>("groupArchive");

    const archived = await app.exec("group.archive", { groupId: group.id });
    expect(archived.ok).toBe(true);
    expect(archive.list()).toHaveLength(1);
    const record = archive.list()[0]!;
    expect(record.group.id).toBe(group.id);
    expect(record.members).toHaveLength(2);
    const noted = await app.exec("group.archiveNote", {
      archiveId: record.id,
      note: "Finished; summary extracted.",
    });
    expect(noted.ok).toBe(true);
    expect(archive.list()[0]?.note).toBe("Finished; summary extracted.");
    expect(
      app.groups().getWindowSnapshot("w1").groups.find((view) => view.group.id === group.id),
    ).toBeUndefined();
    expect(app.tabPort.tabsOf("w1").map((tab) => tab.id)).toEqual(["zotero-pane", "t3"]);

    const restored = await app.exec("group.unarchive", { archiveId: record.id });
    expect(restored.ok).toBe(true);
    const view = app
      .groups()
      .getWindowSnapshot("w1")
      .groups.find((item) => item.group.id === group.id);
    expect(view?.group.name).toBe(group.name);
    expect(view?.members.map((member) => member.descriptor.itemID).sort()).toEqual([100, 200]);
    expect(archive.list()).toHaveLength(0);

    const archivedAgain = await app.exec("group.archive", { groupId: group.id });
    expect(archivedAgain.ok).toBe(true);
    const recordAgain = archive.list()[0]!;
    const deleted = await app.exec("group.archiveDelete", { archiveId: recordAgain.id });
    expect(deleted.ok).toBe(true);
    expect(archive.list()).toHaveLength(0);
    expect(app.tabPort.tabsOf("w1").map((tab) => tab.id)).toEqual(["zotero-pane", "t3"]);
  });

  it("blocks archiving a locked group until it is unlocked", async () => {
    const app = await createApp();
    const group = (await app.exec("group.create", {})).value as Group;
    await app.exec("group.lock", { groupId: group.id });
    const blocked = await app.exec("group.archive", { groupId: group.id });
    expect(blocked.ok).toBe(false);
    expect(app.groups().getGroup(group.id)).toBeDefined();

    await app.exec("group.unlock", { groupId: group.id });
    const archived = await app.exec("group.archive", { groupId: group.id });
    expect(archived.ok).toBe(true);
    expect(app.services.get<GroupArchiveService>("groupArchive").list()).toHaveLength(1);
  });
});

async function waitForCondition(probe: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (probe()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  if (!probe()) {
    throw new Error("condition not met in time");
  }
}

describe("native tab context menu (tab-menu feature)", () => {
  const g = globalThis as Record<string, any>;
  let previousZotero: any;
  let menus: FakeMenuManager;

  beforeEach(() => {
    previousZotero = g.Zotero;
    menus = new FakeMenuManager();
    g.Zotero = { MenuManager: menus };
  });

  afterEach(() => {
    g.Zotero = previousZotero;
  });

  const findItem = (entries: any[], l10nId: string) => {
    const entry = entries.find((item) => item.menuData.l10nID === l10nId);
    expect(entry, `missing menu item ${l10nId}`).toBeDefined();
    return entry!;
  };

  it("binds, unbinds and creates groups from the native tab menu", async () => {
    const app = await createApp();
    expect(app.manager.states().find((state) => state.id === "tab-menu")?.status).toBe("active");
    expect(menus.forTarget("main/tab")).toHaveLength(1);
    const win = app.tabPort.getWindow("w1");
    const getContext = (tabId: string) => () => ({ tabID: tabId, tabType: "note", items: [] });
    const open = (tabId: string) => menus.open("main/tab", getContext(tabId), win);
    const openAddMenu = (tabId: string) => {
      const items = open(tabId);
      return menus.openSubmenu(
        findItem(items, "grouptab-menu-add-to-group"),
        getContext(tabId),
        win,
      );
    };

    const group = (await app.exec("group.create", { name: "Reading", bindActive: false }))
      .value as Group;

    // Unbound note tab: add/new visible, remove hidden, submenu lists the group.
    let items = open("t2");
    expect(findItem(items, "grouptab-menu-add-to-group").state.visible).toBe(true);
    expect(findItem(items, "grouptab-menu-new-group-from-tab").state.visible).toBe(true);
    expect(findItem(items, "grouptab-menu-remove-from-group").state.visible).toBe(false);
    let children = openAddMenu("t2");
    expect(children).toHaveLength(3);
    expect(children[0]!.menuData).toMatchObject({ l10nID: "grouptab-menu-new-group-short" });
    expect(children[1]!.menuData.menuType).toBe("separator");
    expect(children[2]!.menuData).toMatchObject({
      l10nID: "grouptab-menu-group-entry",
      l10nArgs: JSON.stringify({ name: "Reading" }),
    });
    expect(children[2]!.state.enabled).toBe(true);
    expect(children[2]!.menuElem.getAttribute("label")).toBe("Reading");
    expect(findItem(items, "grouptab-menu-add-to-group").menuElem.getAttribute("label")).toBe(
      "Add to group",
    );
    children[2]!.menuData.onCommand({}, children[2]!.ctx);
    await waitForCondition(() => app.groups().getWindowSnapshot("w1").bindings.length === 1);
    expect(app.groups().getWindowSnapshot("w1").bindings[0]).toMatchObject({
      tabId: "t2",
      groupId: group.id,
    });

    // Bound tab: current group entry disabled, remove visible.
    items = open("t2");
    const removeItem = findItem(items, "grouptab-menu-remove-from-group");
    expect(removeItem.state.visible).toBe(true);
    children = openAddMenu("t2");
    expect(children[2]!.menuData.l10nID).toBe("grouptab-menu-group-current-entry");
    expect(children[2]!.state.enabled).toBe(true);
    expect(children[2]!.menuElem.getAttribute("label")).toBe("Reading (current)");

    // Locked group: locked label on other tabs, remove blocked by group-lock.
    expect((await app.exec("group.lock", { groupId: group.id })).ok).toBe(true);
    children = openAddMenu("t1");
    expect(children[2]!.menuData.l10nID).toBe("grouptab-menu-group-locked-entry");
    expect(children[2]!.state.enabled).toBe(false);
    expect(children[2]!.menuElem.getAttribute("label")).toBe("Reading (locked)");
    items = open("t2");
    findItem(items, "grouptab-menu-remove-from-group").menuData.onCommand(
      {},
      findItem(items, "grouptab-menu-remove-from-group").ctx,
    );
    await waitForCondition(() => app.toast.mock.calls.length > 0);
    expect(app.toast).toHaveBeenCalledWith("Group is locked", "warn");
    expect(app.groups().getWindowSnapshot("w1").bindings).toHaveLength(1);

    // Unlock and remove through the menu.
    expect((await app.exec("group.unlock", { groupId: group.id })).ok).toBe(true);
    items = open("t2");
    findItem(items, "grouptab-menu-remove-from-group").menuData.onCommand(
      {},
      findItem(items, "grouptab-menu-remove-from-group").ctx,
    );
    await waitForCondition(() => app.groups().getWindowSnapshot("w1").bindings.length === 0);

    // New group from an unbound tab.
    items = open("t2");
    findItem(items, "grouptab-menu-new-group-from-tab").menuData.onCommand(
      {},
      findItem(items, "grouptab-menu-new-group-from-tab").ctx,
    );
    await waitForCondition(() => app.groups().getWindowSnapshot("w1").groups.length === 2);
    await waitForCondition(() => app.groups().getWindowSnapshot("w1").bindings.length === 1);
    const second = app.groups().getWindowSnapshot("w1");
    const secondBinding = second.bindings[0]!;
    expect(secondBinding.tabId).toBe("t2");
    expect(secondBinding.groupId).not.toBe(group.id);

    // New group from an already grouped tab moves the tab into the new group.
    items = open("t2");
    findItem(items, "grouptab-menu-new-group-from-tab").menuData.onCommand(
      {},
      findItem(items, "grouptab-menu-new-group-from-tab").ctx,
    );
    await waitForCondition(() => app.groups().getWindowSnapshot("w1").groups.length === 3);
    await waitForCondition(() => {
      const snapshot = app.groups().getWindowSnapshot("w1");
      return snapshot.bindings.length === 1 && snapshot.bindings[0]?.groupId !== secondBinding.groupId;
    });

    // Library tab (pinned zotero-pane) never shows grouping actions.
    items = open("zotero-pane");
    expect(findItem(items, "grouptab-menu-add-to-group").state.visible).toBe(false);
    expect(findItem(items, "grouptab-menu-new-group-from-tab").state.visible).toBe(false);
    expect(findItem(items, "grouptab-menu-remove-from-group").state.visible).toBe(false);
  });

  it("blocks multi-tab moves and removals atomically when a group is locked", async () => {
    const app = await createApp();
    const source = (await app.exec("group.create", { name: "Source", bindActive: false }))
      .value as Group;
    expect((await app.exec("group.bindTab", { tabId: "t1", groupId: source.id })).ok).toBe(true);
    expect((await app.exec("group.bindTab", { tabId: "t2", groupId: source.id })).ok).toBe(true);
    expect((await app.exec("group.lock", { groupId: source.id })).ok).toBe(true);

    const blockedUnbind = await app.exec("group.unbindTabs", {
      tabIds: ["t1", "t2"],
      reason: "test",
    });
    expect(blockedUnbind.ok).toBe(false);
    expect(blockedUnbind.cancelled).toBe(true);
    expect(app.groups().getWindowSnapshot("w1").bindings).toHaveLength(2);

    const locked = (await app.exec("group.create", { name: "Locked", bindActive: false }))
      .value as Group;
    expect((await app.exec("group.lock", { groupId: locked.id })).ok).toBe(true);
    const blockedBind = await app.exec("group.bindTabs", {
      tabIds: ["t1", "t2"],
      groupId: locked.id,
    });
    expect(blockedBind.ok).toBe(false);
    expect(blockedBind.cancelled).toBe(true);
    const afterBind = app.groups().getWindowSnapshot("w1");
    expect(afterBind.bindings).toHaveLength(2);
    expect(afterBind.bindings.every((binding) => binding.groupId === source.id)).toBe(true);

    // Unlock, then move both tabs into another group in one call.
    expect((await app.exec("group.unlock", { groupId: source.id })).ok).toBe(true);
    const target = (await app.exec("group.create", { name: "Target", bindActive: false }))
      .value as Group;
    const moved = await app.exec("group.bindTabs", { tabIds: ["t1", "t2"], groupId: target.id });
    expect(moved.ok).toBe(true);
    expect(moved.value).toEqual({ bound: 2, skipped: 0 });
    const snapshot = app.groups().getWindowSnapshot("w1");
    expect(snapshot.bindings.every((binding) => binding.groupId === target.id)).toBe(true);

    // Multi-tab unbind removes every selected tab.
    const removed = await app.exec("group.unbindTabs", { tabIds: ["t1", "t2"] });
    expect(removed.ok).toBe(true);
    expect(removed.value).toEqual({ unbound: 2 });
    expect(app.groups().getWindowSnapshot("w1").bindings).toHaveLength(0);
  });

  it("registers and unregisters the native menu with the feature lifecycle", async () => {
    const app = await createApp();
    expect(menus.registered.size).toBe(1);
    expect(await app.manager.disable("tab-menu")).toBe(true);
    expect(menus.registered.size).toBe(0);
    expect(await app.manager.enable("tab-menu")).toBe(true);
    expect(menus.registered.size).toBe(1);

    // With no groups the submenu offers a single disabled placeholder.
    const win = app.tabPort.getWindow("w1");
    const getContext = () => ({ tabID: "t2", tabType: "note", items: [] });
    const items = menus.open("main/tab", getContext, win);
    const children = menus.openSubmenu(
      findItem(items, "grouptab-menu-add-to-group"),
      getContext,
      win,
    );
    expect(children).toHaveLength(3);
    expect(children[0]!.menuData.l10nID).toBe("grouptab-menu-new-group-short");
    expect(children[1]!.menuData.menuType).toBe("separator");
    expect(children[2]!.menuData.l10nID).toBe("grouptab-menu-no-groups");
    expect(children[2]!.state.enabled).toBe(false);
    expect(children[2]!.menuElem.getAttribute("label")).toBe("No groups yet");
  });

  it("applies native menu actions to the whole multi-selection", async () => {
    const app = await createApp();
    const win = app.tabPort.getWindow("w1");
    const getContext = (tabId: string) => () => ({ tabID: tabId, tabType: "note", items: [] });
    const open = (tabId: string) => menus.open("main/tab", getContext(tabId), win);
    const openAddMenu = (tabId: string) => {
      const items = open(tabId);
      return menus.openSubmenu(
        findItem(items, "grouptab-menu-add-to-group"),
        getContext(tabId),
        win,
      );
    };
    const group = (await app.exec("group.create", { name: "Batch", bindActive: false }))
      .value as Group;

    app.selection.set("w1", ["t1", "t2"]);
    let items = open("t2");
    expect(findItem(items, "grouptab-menu-add-to-group").menuElem.getAttribute("label")).toBe(
      "Add to group (2 tabs)",
    );
    let children = openAddMenu("t2");
    expect(children[2]!.state.enabled).toBe(true);
    children[2]!.menuData.onCommand({}, children[2]!.ctx);
    await waitForCondition(() => app.groups().getWindowSnapshot("w1").bindings.length === 2);
    expect(app.groups().getWindowSnapshot("w1").bindings.map((b) => b.tabId).sort()).toEqual([
      "t1",
      "t2",
    ]);
    expect(app.selection.get("w1")).toEqual([]);

    // Multi remove reports the count and clears the selection afterwards.
    app.selection.set("w1", ["t1", "t2"]);
    items = open("t1");
    const removeItem = findItem(items, "grouptab-menu-remove-from-group");
    expect(removeItem.menuElem.getAttribute("label")).toBe("Remove from group (2 tabs)");
    removeItem.menuData.onCommand({}, removeItem.ctx);
    await waitForCondition(() => app.groups().getWindowSnapshot("w1").bindings.length === 0);
    expect(app.selection.get("w1")).toEqual([]);

    // Submenu "New group…" creates one group from the whole selection.
    app.selection.set("w1", ["t1", "t3"]);
    children = openAddMenu("t1");
    const newGroupItem = children.find(
      (child: any) => child.menuData.l10nID === "grouptab-menu-new-group-short",
    );
    expect(newGroupItem).toBeDefined();
    newGroupItem!.menuData.onCommand({}, newGroupItem!.ctx);
    await waitForCondition(() => app.groups().getWindowSnapshot("w1").groups.length === 2);
    await waitForCondition(() => app.groups().getWindowSnapshot("w1").bindings.length === 2);
    const snapshot = app.groups().getWindowSnapshot("w1");
    const newView = snapshot.groups.find((view) => view.group.id !== group.id)!;
    expect(newView.members.map((member) => member.tabId).sort()).toEqual(["t1", "t3"]);
    expect(app.selection.get("w1")).toEqual([]);
  });
});
