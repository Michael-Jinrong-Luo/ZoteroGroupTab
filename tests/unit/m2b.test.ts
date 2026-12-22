import { describe, expect, it, vi } from "vitest";
import { AuditLog } from "../../src/kernel/audit";
import { CommandBus } from "../../src/kernel/command-bus";
import type { UiContext } from "../../src/kernel/contracts";
import { EventBus } from "../../src/kernel/event-bus";
import { FeatureManager } from "../../src/kernel/feature-manager";
import { L10nService } from "../../src/kernel/l10n";
import { Registry } from "../../src/kernel/registry";
import { ServiceContainer } from "../../src/kernel/services";
import { StateStore } from "../../src/kernel/state-store";
import { PaletteRegistry, type PaletteService } from "../../src/core/palette";
import { FEATURE_MODULES } from "../../src/features/index";
import { ZoteroNativeMenuAdapter } from "../../src/infrastructure/zotero/zotero-menu-adapter";
import type { GroupsService } from "../../src/features/groups-core/types";
import type { Group } from "../../src/core/domain/types";
import {
  createTestLogger,
  FakeItemPort,
  FakeLibraryPort,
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
  itemPort.addItem({ itemID: 100, title: "Paper A", year: 2020, dateAdded: "2023-01-01" });
  itemPort.addItem({ itemID: 200, title: "Note B", dateAdded: "2022-01-01" });
  itemPort.addItem({ itemID: 101, title: "Paper C", year: 2021, dateAdded: "2021-01-01" });
  const libraryPort = new FakeLibraryPort();
  const palette = new PaletteRegistry();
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
  services.provide("test", "palette", palette);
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
    palette,
    l10n,
    manager,
    commandBus,
    toast,
    refresh,
    exec,
    groups: () => services.get<GroupsService>("groups"),
    tabOrder: () => tabPort.tabsOf("w1").map((tab) => tab.id),
    memberOrder: (groupId: string) =>
      services
        .get<GroupsService>("groups")
        .getWindowSnapshot("w1")
        .groups.find((view) => view.group.id === groupId)
        ?.members.map((member) => member.tabId) ?? [],
  };
}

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

describe("group-sort feature", () => {
  it("sorts group members by title, year, date added and reading status", async () => {
    const app = await createApp();
    app.itemPort.addItem({ itemID: 100, title: "Zeta", year: 2022, dateAdded: "2023-01-01" });
    app.itemPort.addItem({ itemID: 101, title: "Alpha", year: 2020, dateAdded: "2021-01-01" });
    app.itemPort.addItem({ itemID: 200, title: "Beta", dateAdded: "2022-01-01" });
    const group = (await app.exec("group.create", { name: "Sortable", bindActive: false }))
      .value as Group;
    for (const tabId of ["t1", "t2", "t3"]) {
      await app.exec("group.bindTab", { tabId, groupId: group.id });
    }
    expect(app.memberOrder(group.id)).toEqual(["t1", "t2", "t3"]);

    const byTitle = await app.exec("group.sort", { groupId: group.id, by: "title" });
    expect(byTitle.ok).toBe(true);
    expect(app.memberOrder(group.id)).toEqual(["t3", "t2", "t1"]);
    expect(app.tabOrder()).toEqual(["zotero-pane", "t3", "t2", "t1"]);

    await app.exec("group.sort", { groupId: group.id, by: "year", direction: "asc" });
    // Beta has no year (0) → first, then Alpha 2020, Zeta 2022.
    expect(app.memberOrder(group.id)).toEqual(["t2", "t3", "t1"]);

    await app.exec("group.sort", { groupId: group.id, by: "dateAdded", direction: "desc" });
    expect(app.memberOrder(group.id)).toEqual(["t1", "t2", "t3"]);

    await app.exec("reading.setStatus", { itemID: 100, status: "done" });
    await app.exec("reading.setStatus", { itemID: 101, status: "reading" });
    await app.exec("reading.setStatus", { itemID: 200, status: "to-read" });
    await app.exec("group.sort", { groupId: group.id, by: "readingStatus", direction: "asc" });
    // reading (101/t3) → to-read (200/t2) → done (100/t1)
    expect(app.memberOrder(group.id)).toEqual(["t3", "t2", "t1"]);

    // Locked groups block sorting through group-lock's beforeReorder interceptor.
    await app.exec("group.lock", { groupId: group.id });
    const blocked = await app.exec("group.sort", { groupId: group.id, by: "title" });
    expect(blocked.cancelled).toBe(true);
    expect(blocked.reason).toBe("group is locked");
    expect(app.memberOrder(group.id)).toEqual(["t3", "t2", "t1"]);
    await app.exec("group.unlock", { groupId: group.id });

    // Group context menu exposes the four sort keys.
    const sortMenus = app.registry.menus("group").filter((menu) => menu.id.startsWith("group-sort."));
    expect(sortMenus.map((menu) => menu.id).sort()).toEqual([
      "group-sort.menu.dateAdded",
      "group-sort.menu.readingStatus",
      "group-sort.menu.title",
      "group-sort.menu.year",
    ]);
    expect(app.services.has("groupSort")).toBe(true);
    expect(await app.manager.disable("group-sort")).toBe(true);
    expect(app.registry.has("commands", "group.sort")).toBe(false);
  });
});

describe("duplicate-tabs feature", () => {
  it("detects duplicate tabs and keeps one / moves together / keeps all", async () => {
    const app = await createApp();
    const group = (await app.exec("group.create", { name: "Dup", bindActive: false }))
      .value as Group;
    await app.exec("group.bindTab", { tabId: "t1", groupId: group.id });
    app.tabPort.addTab("w1", { id: "t1dup", type: "reader", title: "Paper A", itemID: 100 });

    const scanned = await app.exec("duplicates.scan", {});
    const groups = (scanned.value as { groups: any[] }).groups;
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ itemID: 100, title: "Paper A" });
    expect(groups[0].tabs.map((tab: any) => tab.tabId)).toEqual(["t1", "t1dup"]);

    // Keep one: the selected/bound tab t1 stays, t1dup closes.
    const kept = await app.exec("duplicates.keepOne", { itemID: 100 });
    expect(kept.value).toMatchObject({ closed: 1, skipped: 0 });
    expect(app.tabPort.listTabs("w1").some((tab) => tab.tabId === "t1dup")).toBe(false);
    expect(app.toast).toHaveBeenCalledWith("Closed 1 duplicate tabs", "info");

    // Moving all duplicates of item 200 into one group.
    const target = (await app.exec("group.create", { name: "Target", bindActive: false }))
      .value as Group;
    app.tabPort.addTab("w1", { id: "t2dup", type: "note", title: "Note B", itemID: 200 });
    const moved = await app.exec("duplicates.moveTogether", { itemID: 200, groupId: target.id });
    expect(moved.value).toMatchObject({ bound: 2, skipped: 0 });
    const snapshot = app.groups().getWindowSnapshot("w1");
    expect(snapshot.bindings.filter((binding) => binding.groupId === target.id)).toHaveLength(2);
    expect(app.toast).toHaveBeenCalledWith("Moved 2 tabs into the group", "info");

    // Keep all dismisses the duplicate row for this window.
    expect((await app.exec("duplicates.dismiss", { itemID: 200 })).ok).toBe(true);
    expect(app.toast).toHaveBeenCalledWith("Kept all duplicate tabs", "info");
    const afterDismiss = await app.exec("duplicates.scan", {});
    expect((afterDismiss.value as { groups: any[] }).groups).toHaveLength(0);
  });

  it("skips duplicate tabs that belong to a locked group", async () => {
    const app = await createApp();
    const group = (await app.exec("group.create", { name: "Locked", bindActive: false }))
      .value as Group;
    await app.exec("group.bindTab", { tabId: "t1", groupId: group.id });
    await app.exec("group.lock", { groupId: group.id });
    app.tabPort.addTab("w1", { id: "t1dup", type: "reader", title: "Paper A", itemID: 100 });

    // Keep the unbound duplicate: closing the bound one requires unbinding the locked group.
    const blocked = await app.exec("duplicates.keep", { itemID: 100, tabId: "t1dup" });
    expect(blocked.value).toMatchObject({ closed: 0, skipped: 1 });
    expect(app.toast).toHaveBeenCalledWith("1 tabs were skipped (locked group)", "warn");
    expect(app.tabPort.listTabs("w1").some((tab) => tab.tabId === "t1")).toBe(true);
    expect(app.memberOrder(group.id)).toEqual(["t1"]);

    await app.exec("group.unlock", { groupId: group.id });
    const closed = await app.exec("duplicates.keep", { itemID: 100, tabId: "t1dup" });
    expect(closed.value).toMatchObject({ closed: 1, skipped: 0 });
    expect(app.memberOrder(group.id)).toEqual([]);

    expect(await app.manager.disable("duplicate-tabs")).toBe(true);
    expect(app.services.has("duplicates")).toBe(false);
  });
});

describe("batch-open feature", () => {
  it("opens selected items into a new group and summarizes skipped items", async () => {
    const app = await createApp();
    app.itemPort.addItem({ itemID: 102, title: "No PDF" });
    app.libraryPort.setTarget(100, { itemID: 100, kind: "reader", title: "Paper A" });
    app.libraryPort.setTarget(101, { itemID: 101, kind: "reader", title: "Paper C" });
    app.libraryPort.setTarget(200, { itemID: 200, kind: "note", title: "Note B" });
    app.libraryPort.setTarget(102, null);
    app.libraryPort.selectedItemIDs = [100, 200, 102, 999];

    const result = await app.exec("batch.openSelected", { groupName: "Batch Test" });
    expect(result.ok).toBe(true);
    const value = result.value as any;
    expect(value).toMatchObject({ opened: 2, skipped: 2, cancelled: false });
    expect(value.skippedItems.map((item: any) => item.reason).sort()).toEqual([
      "no-attachment",
      "unsupported",
    ]);
    const view = app
      .groups()
      .getWindowSnapshot("w1")
      .groups.find((item) => item.group.id === value.groupId);
    expect(view?.group.name).toBe("Batch Test");
    expect(view?.members).toHaveLength(2);
    expect(app.toast).toHaveBeenCalledWith("Opened 2 items, skipped 2", "info");

    // Confirmation is requested above the configured threshold.
    app.manager.getContext("batch-open")?.settings.set("confirmThreshold", 2);
    app.libraryPort.selectedItemIDs = [100, 200, 101];
    const openCallsBefore = app.tabPort.openCalls.length;
    const confirm = await app.exec("batch.openSelected", {});
    expect(confirm.value).toEqual({ needsConfirm: true, count: 3, threshold: 2 });
    expect(app.tabPort.openCalls.length).toBe(openCallsBefore);
    const confirmed = await app.exec("batch.openSelected", { confirmed: true });
    expect(confirmed.value).toMatchObject({ opened: 3, skipped: 0 });

    // No selection shows a notice.
    app.libraryPort.selectedItemIDs = [];
    const none = await app.exec("batch.openSelected", {});
    expect(none.ok).toBe(true);
    expect(none.value).toBeNull();
    expect(app.toast).toHaveBeenCalledWith("Select items in the library first", "warn");
  });

  it("opens the current collection, supports cancellation and exposes job status", async () => {
    const app = await createApp();
    app.libraryPort.setTarget(100, { itemID: 100, kind: "reader", title: "Paper A" });
    app.libraryPort.setTarget(101, { itemID: 101, kind: "reader", title: "Paper C" });
    app.libraryPort.setTarget(200, { itemID: 200, kind: "note", title: "Note B" });
    app.libraryPort.selectedCollection = { id: 7, name: "My Collection" };
    app.libraryPort.collections.set(7, [100, 200]);

    const collectionResult = await app.exec("batch.openCollection", {});
    const value = collectionResult.value as any;
    expect(value).toMatchObject({ opened: 2, skipped: 0, cancelled: false });
    const view = app
      .groups()
      .getWindowSnapshot("w1")
      .groups.find((item) => item.group.id === value.groupId);
    expect(view?.group.name).toBe("My Collection");
    const status = await app.exec("batch.status", {});
    expect(status.value).toMatchObject({ opened: 2, running: false });

    // Cancel after the first item opens: the loop stops before the second.
    const originalOpen = app.tabPort.openTab.bind(app.tabPort);
    let calls = 0;
    app.tabPort.openTab = async (windowId, spec) => {
      calls += 1;
      const opened = await originalOpen(windowId, spec);
      if (calls === 1) {
        await app.exec("batch.cancel", {});
      }
      return opened;
    };
    try {
      app.libraryPort.selectedItemIDs = [100, 200, 101];
      const cancelled = await app.exec("batch.openSelected", {
        confirmed: true,
        groupName: "Cancelled Batch",
      });
      expect(cancelled.value).toMatchObject({ cancelled: true, opened: 1 });
      expect(app.toast).toHaveBeenCalledWith("Batch open cancelled", "info");
    } finally {
      app.tabPort.openTab = originalOpen;
    }

    expect(await app.manager.disable("batch-open")).toBe(true);
    expect(app.registry.has("commands", "batch.openSelected")).toBe(false);
  });
});

describe("quick-switcher and hotkeys features", () => {
  it("searches tabs, groups, commands and workspace providers and runs items", async () => {
    const app = await createApp();
    const group = (await app.exec("group.create", { name: "Reading", bindActive: false }))
      .value as Group;
    await app.exec("group.bindTab", { tabId: "t1", groupId: group.id });
    await app.exec("group.bindTab", { tabId: "t2", groupId: group.id });
    await app.exec("workspace.save", { name: "Reading WS" });
    const palette = app.services.get<PaletteService>("palette");
    expect(palette.providers().map((provider) => provider.id)).toEqual(
      expect.arrayContaining(["commands", "tabs", "groups", "workspaces"]),
    );

    const all = await palette.search("", { windowId: "w1" });
    const kinds = new Set(all.map((item) => item.kind));
    expect(kinds.has("tab")).toBe(true);
    expect(kinds.has("group")).toBe(true);
    expect(kinds.has("command")).toBe(true);
    expect(kinds.has("workspace")).toBe(true);

    // Group item focuses the group's first tab.
    await app.tabPort.select("w1", "t2");
    const groupItem = (await palette.search("reading", { windowId: "w1" })).find(
      (item) => item.kind === "group" && item.title === "Reading",
    );
    expect(groupItem).toBeDefined();
    await groupItem!.run();
    await waitForCondition(() => app.tabPort.getSelectedTabId("w1") === "t1");

    // Tab item selects the tab.
    const tabItem = (await palette.search("Paper C", { windowId: "w1" })).find(
      (item) => item.kind === "tab" && item.title === "Paper C",
    );
    expect(tabItem).toBeDefined();
    await tabItem!.run();
    await waitForCondition(() => app.tabPort.getSelectedTabId("w1") === "t3");

    // Command provider only lists palette-opted-in commands.
    const commandItems = await palette.search("refresh", { windowId: "w1" });
    expect(commandItems.some((item) => item.kind === "command" && item.title === "Refresh")).toBe(
      true,
    );
    expect((await palette.search("rename", { windowId: "w1" })).some((item) => item.kind === "command")).toBe(
      false,
    );

    // Workspace provider opens the workspace through the command bus.
    const workspaceItem = (await palette.search("Reading WS", { windowId: "w1" })).find(
      (item) => item.kind === "workspace",
    );
    expect(workspaceItem).toBeDefined();
    await workspaceItem!.run();
    await waitForCondition(
      () =>
        app
          .groups()
          .getWindowSnapshot("w1")
          .groups.filter((view) => view.group.name === "Reading").length >= 2,
    );

    // A failing provider is isolated and does not break the palette.
    const broken = palette.registerProvider({
      id: "broken",
      search() {
        throw new Error("boom");
      },
    });
    expect((await palette.search("Paper", { windowId: "w1" })).length).toBeGreaterThan(0);
    broken.dispose();
    expect(palette.providers().some((provider) => provider.id === "broken")).toBe(false);

    // Without a real window, palette.open reports no-window instead of throwing.
    const opened = await app.exec("palette.open", { windowId: "w1" });
    expect(opened.ok).toBe(true);
    expect(opened.value).toBe(false);
    expect(app.toast).toHaveBeenCalledWith("No active window", "warn");

    // Hotkey settings can be toggled and are persisted as feature prefs.
    expect((await app.exec("hotkeys.setEnabled", { enabled: false })).ok).toBe(true);
    expect(app.prefs.get("extensions.grouptab.features.group-hotkeys.enabled")).toBe(false);
    expect((await app.exec("hotkeys.setPaletteEnabled", { enabled: false })).ok).toBe(true);
    expect(app.prefs.get("extensions.grouptab.features.group-hotkeys.paletteEnabled")).toBe(false);

    // Disabling quick-switcher removes its built-in providers but keeps external ones.
    expect(await app.manager.disable("quick-switcher")).toBe(true);
    expect(app.registry.has("commands", "palette.open")).toBe(false);
    expect(palette.providers().some((provider) => provider.id === "tabs")).toBe(false);
    expect(palette.providers().some((provider) => provider.id === "workspaces")).toBe(true);
    expect(await app.manager.enable("quick-switcher")).toBe(true);
    expect(app.registry.has("commands", "palette.open")).toBe(true);
    expect(palette.providers().some((provider) => provider.id === "tabs")).toBe(true);
  });
});
