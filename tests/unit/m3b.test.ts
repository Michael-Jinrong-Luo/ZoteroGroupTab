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
import { PaletteRegistry } from "../../src/core/palette";
import { FEATURE_MODULES } from "../../src/features/index";
import { ZoteroNativeMenuAdapter } from "../../src/infrastructure/zotero/zotero-menu-adapter";
import type { GroupsService } from "../../src/features/groups-core/types";
import type { FocusModeService } from "../../src/features/focus-mode/service";
import type { GroupNotesService } from "../../src/features/group-notes/service";
import type { CollectionSyncService } from "../../src/features/collection-sync/service";
import type { Workspace } from "../../src/features/workspaces/service";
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
  itemPort.addItem({ itemID: 100, title: "Paper A", year: 2020, itemType: "journalArticle" });
  itemPort.addItem({ itemID: 200, title: "Note B", itemType: "note" });
  itemPort.addItem({ itemID: 101, title: "Paper C", year: 2021, itemType: "journalArticle" });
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
    l10n,
    manager,
    commandBus,
    toast,
    refresh,
    exec,
    groups: () => services.get<GroupsService>("groups"),
    focus: () => services.get<FocusModeService>("focusMode"),
    notes: () => services.get<GroupNotesService>("groupNotes"),
    collectionSync: () => services.get<CollectionSyncService>("collectionSync"),
    bindingOf: (tabId: string) =>
      services
        .get<GroupsService>("groups")
        .getWindowSnapshot("w1")
        .bindings.find((binding) => binding.tabId === tabId && !binding.orphaned),
  };
}

async function waitForCondition(probe: () => boolean, timeoutMs = 2500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (probe()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (!probe()) {
    throw new Error("condition not met in time");
  }
}

describe("focus-mode feature", () => {
  it("enters, toggles and exits focus on a group, and switches workspaces", async () => {
    const app = await createApp();
    expect(app.manager.states().every((state) => state.status === "active")).toBe(true);
    const groupA = (await app.exec("group.create", { name: "Focus A", bindActive: false }))
      .value as Group;
    const groupB = (await app.exec("group.create", { name: "Focus B", bindActive: false }))
      .value as Group;
    await app.exec("group.bindTab", { tabId: "t1", groupId: groupA.id });
    await app.exec("group.bindTab", { tabId: "t2", groupId: groupA.id });
    await app.exec("group.bindTab", { tabId: "t3", groupId: groupB.id });

    const entered = await app.exec("focus.enter", { groupId: groupA.id });
    expect(entered.ok).toBe(true);
    expect(app.focus().isFocused("w1", groupA.id)).toBe(true);
    expect(app.tabPort.getSelectedTabId("w1")).toBe("t1");
    expect(app.toast).toHaveBeenCalledWith('Focusing on "Focus A"', "info");

    const exited = await app.exec("focus.toggle", { groupId: groupA.id });
    expect(exited.value).toMatchObject({ focused: false, groupId: null });
    expect(app.focus().isFocused("w1")).toBe(false);
    expect(app.toast).toHaveBeenCalledWith("Focus mode off", "info");

    // Toggle without a group focuses the group of the selected tab.
    await app.tabPort.select("w1", "t3");
    const toggled = await app.exec("focus.toggle", {});
    expect(toggled.value).toMatchObject({ focused: true, groupId: groupB.id });
    expect(app.focus().isFocused("w1", groupB.id)).toBe(true);

    // Group menu exposes enter/exit entries.
    const focusMenus = app.registry
      .menus("group")
      .filter((menu) => menu.id.startsWith("focus-mode."));
    expect(focusMenus.map((menu) => menu.id).sort()).toEqual([
      "focus-mode.menu.enter",
      "focus-mode.menu.exit",
    ]);

    // Workspace switch closes current grouped tabs and focuses the new group.
    const workspace = (await app.exec("workspace.save", { name: "Focus WS" }))
      .value as Workspace;
    const switched = await app.exec("focus.switchWorkspace", {
      workspaceId: workspace.id,
      closeCurrent: true,
    });
    expect(switched.ok).toBe(true);
    const value = switched.value as { opened: number; focusedGroupId?: string };
    expect(value.opened).toBe(3);
    expect(value.focusedGroupId).toBeTruthy();
    expect(app.focus().isFocused("w1", value.focusedGroupId!)).toBe(true);
    const view = app
      .groups()
      .getWindowSnapshot("w1")
      .groups.find((item) => item.group.id === value.focusedGroupId);
    expect(view?.members.length).toBeGreaterThan(0);
    expect(app.tabPort.getSelectedTabId("w1")).toBe(view!.members[0]!.tabId);

    expect(await app.manager.disable("focus-mode")).toBe(true);
    expect(app.registry.has("commands", "focus.enter")).toBe(false);
    expect(app.services.has("focusMode")).toBe(false);
  });
});

describe("group-notes feature", () => {
  it("binds, creates, opens and unbinds project notes; group deletion keeps the note", async () => {
    const app = await createApp();
    app.itemPort.addItem({ itemID: 300, title: "Project Note", itemType: "note" });
    const group = (await app.exec("group.create", { name: "Notes Group", bindActive: false }))
      .value as Group;

    // Binding a non-note item is rejected.
    const invalid = await app.exec("groupNotes.bind", { groupId: group.id, noteItemID: 101 });
    expect(invalid.ok).toBe(false);
    expect(app.toast).toHaveBeenCalledWith("Current tab is not a note", "warn");

    const bound = await app.exec("groupNotes.bind", { groupId: group.id, noteItemID: 300 });
    expect(bound.ok).toBe(true);
    expect(bound.value).toMatchObject({ groupId: group.id, noteItemID: 300 });
    expect(app.toast).toHaveBeenCalledWith("Project note bound", "info");

    const opened = await app.exec("groupNotes.open", { groupId: group.id });
    expect(opened.ok).toBe(true);
    const openValue = opened.value as { tabId: string; reused: boolean };
    expect(openValue.reused).toBe(false);
    expect(app.tabPort.listTabs("w1").some((tab) => tab.tabId === openValue.tabId)).toBe(true);
    const reopened = await app.exec("groupNotes.open", { groupId: group.id });
    expect((reopened.value as { reused: boolean }).reused).toBe(true);
    expect(app.tabPort.getSelectedTabId("w1")).toBe(openValue.tabId);

    // Bind the currently selected note tab.
    const group2 = (await app.exec("group.create", { name: "Notes Group 2", bindActive: false }))
      .value as Group;
    app.tabPort.addTab("w1", { id: "noteTab", type: "note", title: "Current Note", itemID: 200 });
    await app.tabPort.select("w1", "noteTab");
    const current = await app.exec("groupNotes.bind", { groupId: group2.id });
    expect(current.ok).toBe(true);
    expect((current.value as { noteItemID: number }).noteItemID).toBe(200);

    // Create a new project note via LibraryPort.createNote and bind it.
    app.libraryPort.onNoteCreated = (id, title) => {
      app.itemPort.addItem({ itemID: id, title, itemType: "note" });
    };
    const group3 = (await app.exec("group.create", { name: "Notes Group 3", bindActive: false }))
      .value as Group;
    const created = await app.exec("groupNotes.create", { groupId: group3.id });
    expect(created.ok).toBe(true);
    const createdValue = created.value as { noteItemID: number };
    expect(app.itemPort.exists(createdValue.noteItemID)).toBe(true);
    expect(app.toast).toHaveBeenCalledWith("Project note created and bound", "info");

    // Unbind removes only the binding.
    expect((await app.exec("groupNotes.unbind", { groupId: group.id })).value).toBe(true);
    expect(app.notes().get(group.id)).toBeUndefined();
    expect(app.itemPort.exists(300)).toBe(true);
    expect(app.toast).toHaveBeenCalledWith("Project note unbound", "info");

    // Deleting a group removes the binding but keeps the note item.
    expect((await app.exec("group.delete", { groupId: group2.id })).ok).toBe(true);
    await waitForCondition(() => !app.notes().get(group2.id));
    expect(app.itemPort.exists(200)).toBe(true);

    expect(await app.manager.disable("group-notes")).toBe(true);
    expect(app.registry.has("commands", "groupNotes.bind")).toBe(false);
    expect(app.services.has("groupNotes")).toBe(false);
  });
});

describe("collection-sync feature", () => {
  it("links a group to a collection, auto-assigns matching tabs and writes back only when confirmed", async () => {
    const app = await createApp();
    app.itemPort.setFacts({
      itemID: 100,
      itemType: "journalArticle",
      title: "Paper A",
      authors: [],
      year: 2020,
      tags: [],
      collectionIDs: [7],
      collectionNames: ["Reading List"],
      hasAnnotations: false,
    });
    app.itemPort.setFacts({
      itemID: 101,
      itemType: "journalArticle",
      title: "Paper C",
      authors: [],
      year: 2021,
      tags: [],
      collectionIDs: [8],
      collectionNames: ["Other List"],
      hasAnnotations: false,
    });
    app.libraryPort.addCollection(7, "Reading List", [100]);
    app.libraryPort.addCollection(8, "Other List", [101]);
    app.libraryPort.selectedCollection = { id: 7, name: "Reading List" };
    const group = (await app.exec("group.create", { name: "Collection Group", bindActive: false }))
      .value as Group;

    const linked = await app.exec("collectionSync.link", { groupId: group.id });
    expect(linked.ok).toBe(true);
    expect(linked.value).toMatchObject({ groupId: group.id, collectionID: 7 });
    expect(app.toast).toHaveBeenCalledWith('Linked to collection "Reading List"', "info");
    expect(app.collectionSync().list()).toHaveLength(1);

    // New tabs whose item belongs to a linked collection join the group.
    app.tabPort.addTab("w1", { id: "c1", type: "note", title: "From Collection", itemID: 100 });
    app.tabPort.addTab("w1", { id: "c2", type: "note", title: "Other Collection", itemID: 101 });
    app.tabPort.emitChanged("open");
    await waitForCondition(() => app.bindingOf("c1")?.groupId === group.id);
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(app.bindingOf("c2")).toBeUndefined();

    // Write-back to a linked collection requires confirmation first.
    app.tabPort.addTab("w1", { id: "c3", type: "note", title: "Note B", itemID: 200 });
    await app.exec("group.bindTab", { tabId: "c3", groupId: group.id });
    const confirmUpdate = await app.exec("collectionSync.pushGroup", { groupId: group.id });
    expect(confirmUpdate.ok).toBe(true);
    expect(confirmUpdate.value).toMatchObject({
      needsConfirm: true,
      mode: "update",
      count: 2,
      collectionName: "Reading List",
    });
    expect(app.libraryPort.collections.get(7)).toEqual([100]);
    const updated = await app.exec("collectionSync.pushGroup", {
      groupId: group.id,
      confirmed: true,
    });
    expect(updated.value).toMatchObject({ mode: "update", added: 1, collectionID: 7 });
    expect(app.libraryPort.collections.get(7)?.sort()).toEqual([100, 200]);
    expect(app.toast).toHaveBeenCalledWith("Added 1 items to collection", "info");

    // Creating a collection from an unlinked group also requires confirmation.
    const group2 = (await app.exec("group.create", { name: "New Group", bindActive: false }))
      .value as Group;
    await app.exec("group.bindTab", { tabId: "c2", groupId: group2.id });
    const confirmCreate = await app.exec("collectionSync.pushGroup", { groupId: group2.id });
    expect(confirmCreate.value).toMatchObject({
      needsConfirm: true,
      mode: "create",
      count: 1,
      groupName: "New Group",
      collectionName: "New Group",
    });
    expect(app.libraryPort.collections.size).toBe(2);
    const created = await app.exec("collectionSync.pushGroup", {
      groupId: group2.id,
      confirmed: true,
    });
    expect(created.ok).toBe(true);
    const createdValue = created.value as { mode: string; added: number; collectionID: number };
    expect(createdValue).toMatchObject({ mode: "create", added: 1 });
    expect(app.collectionSync().getByGroup(group2.id)?.collectionID).toBe(createdValue.collectionID);
    expect(app.libraryPort.collections.get(createdValue.collectionID)).toEqual([101]);
    expect(app.toast).toHaveBeenCalledWith("Collection created with 1 items", "info");

    // Failure rolls back: no link is stored when collection creation fails.
    const group3 = (await app.exec("group.create", { name: "Failing Group", bindActive: false }))
      .value as Group;
    app.tabPort.addTab("w1", { id: "c4", type: "note", title: "Extra", itemID: 200 });
    await app.exec("group.bindTab", { tabId: "c4", groupId: group3.id });
    app.libraryPort.failCollectionCreate = true;
    const failed = await app.exec("collectionSync.pushGroup", {
      groupId: group3.id,
      confirmed: true,
    });
    expect(failed.ok).toBe(false);
    expect(app.collectionSync().getByGroup(group3.id)).toBeUndefined();
    expect(app.toast).toHaveBeenCalledWith("Collection sync failed", "error");
    app.libraryPort.failCollectionCreate = false;
    const retried = await app.exec("collectionSync.pushGroup", {
      groupId: group3.id,
      confirmed: true,
    });
    expect(retried.ok).toBe(true);
    const group3Link = app.collectionSync().getByGroup(group3.id);
    expect(group3Link?.collectionID).toBeTruthy();
    expect(app.libraryPort.collections.get(group3Link!.collectionID)).toEqual([200]);

    // Failure while adding items to a linked collection keeps the old contents.
    app.libraryPort.failCollectionAdd = true;
    app.tabPort.addTab("w1", { id: "c5", type: "note", title: "Another", itemID: 100 });
    await app.exec("group.bindTab", { tabId: "c5", groupId: group3.id });
    const addFailed = await app.exec("collectionSync.pushGroup", {
      groupId: group3.id,
      confirmed: true,
    });
    expect(addFailed.ok).toBe(false);
    expect(app.libraryPort.collections.get(group3Link!.collectionID)).toEqual([200]);
    app.libraryPort.failCollectionAdd = false;

    // Unlink keeps the collection; deleting a group removes its link.
    expect((await app.exec("collectionSync.unlink", { groupId: group.id })).value).toBe(true);
    expect(app.toast).toHaveBeenCalledWith("Collection link removed", "info");
    expect(app.libraryPort.collections.has(7)).toBe(true);
    expect((await app.exec("group.delete", { groupId: group2.id })).ok).toBe(true);
    await waitForCondition(() => !app.collectionSync().getByGroup(group2.id));
    expect(app.libraryPort.collections.has(createdValue.collectionID)).toBe(true);

    expect(await app.manager.disable("collection-sync")).toBe(true);
    expect(app.registry.has("commands", "collectionSync.link")).toBe(false);
    expect(app.services.has("collectionSync")).toBe(false);
  });
});
