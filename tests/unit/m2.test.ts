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
import type { RecoveryService, SnapshotMeta } from "../../src/features/recovery-center/service";
import type { Workspace, WorkspaceService } from "../../src/features/workspaces/service";
import type { ReadingQueueService } from "../../src/features/reading-queue/service";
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
    workspaces: () => services.get<WorkspaceService>("workspaces"),
    recovery: () => services.get<RecoveryService>("recovery"),
    reading: () => services.get<ReadingQueueService>("readingQueue"),
  };
}

function mockFileGlobals() {
  const g = globalThis as Record<string, any>;
  const previous = { PathUtils: g.PathUtils, IOUtils: g.IOUtils };
  const files = new Map<string, string>();
  g.PathUtils = { join: (...parts: string[]) => parts.join("/") };
  g.IOUtils = {
    exists: async (p: string) => files.has(p),
    readUTF8: async (p: string) => {
      if (!files.has(p)) {
        throw new Error("missing");
      }
      return files.get(p)!;
    },
    writeUTF8: async (p: string, data: string) => {
      files.set(p, data);
    },
    makeDirectory: async () => undefined,
    remove: async (p: string) => {
      files.delete(p);
    },
    move: async (a: string, b: string) => {
      files.set(b, files.get(a) ?? "");
      files.delete(a);
    },
  };
  return {
    files,
    restore: () => {
      g.PathUtils = previous.PathUtils;
      g.IOUtils = previous.IOUtils;
    },
  };
}

describe("workspaces feature", () => {
  it("saves, opens (replace / append), updates, renames and deletes workspaces", async () => {
    const app = await createApp();
    expect(app.manager.states().every((state) => state.status === "active")).toBe(true);
    const group = (await app.exec("group.create", { name: "Reading", bindActive: false }))
      .value as Group;
    await app.exec("group.bindTab", { tabId: "t1", groupId: group.id });
    await app.exec("group.bindTab", { tabId: "t2", groupId: group.id });

    const saved = (await app.exec("workspace.save", { name: "Reading WS" })).value as Workspace;
    expect(saved.name).toBe("Reading WS");
    expect(saved.groups).toHaveLength(1);
    expect(saved.groups[0]!.tabs.map((tab) => tab.itemID)).toEqual([100, 200]);
    expect(app.toast).toHaveBeenCalledWith("Workspace saved: Reading WS", "info");

    // Replace: another group's tab is closed and its group removed, then the
    // workspace groups/tabs are recreated.
    const other = (await app.exec("group.create", { name: "Other", bindActive: false }))
      .value as Group;
    await app.exec("group.bindTab", { tabId: "t3", groupId: other.id });
    const replaced = (await app.exec("workspace.open", { id: saved.id, mode: "replace" }))
      .value as { mode: string; groups: number; opened: number; missing: number };
    expect(replaced).toMatchObject({ mode: "replace", groups: 1, opened: 2, missing: 0 });
    let snapshot = app.groups().getWindowSnapshot("w1");
    expect(snapshot.groups.some((view) => view.group.id === other.id)).toBe(false);
    expect(snapshot.groups.filter((view) => view.group.name === "Reading")).toHaveLength(1);
    expect(snapshot.groups[0]!.members).toHaveLength(2);
    expect(app.tabPort.listTabs("w1").some((tab) => tab.tabId === "t3")).toBe(false);
    // Pre-open snapshot and workspace history recorded.
    expect(app.recovery().list().some((meta) => meta.kind === "pre-open")).toBe(true);
    expect(app.recovery().listHistory().some((entry) => entry.kind === "workspace-open")).toBe(true);

    // Append keeps existing groups and adds another copy of the workspace.
    const appended = (await app.exec("workspace.open", { id: saved.id, mode: "append" }))
      .value as { opened: number; missing: number };
    expect(appended).toMatchObject({ opened: 2, missing: 0 });
    snapshot = app.groups().getWindowSnapshot("w1");
    expect(snapshot.groups.filter((view) => view.group.name === "Reading")).toHaveLength(2);

    // Locked group blocks replace without closing anything.
    const lockedGroup = snapshot.groups[0]!.group;
    await app.exec("group.lock", { groupId: lockedGroup.id });
    const tabsBefore = app.tabPort.listTabs("w1").length;
    const blocked = await app.exec("workspace.open", { id: saved.id, mode: "replace" });
    expect(blocked.cancelled).toBe(true);
    expect(blocked.reason).toBe("group is locked");
    expect(app.tabPort.listTabs("w1").length).toBe(tabsBefore);
    await app.exec("group.unlock", { groupId: lockedGroup.id });

    // Missing items are skipped and reported.
    app.itemPort.removeItem(200);
    const partial = (await app.exec("workspace.open", { id: saved.id, mode: "append" }))
      .value as { opened: number; missing: number };
    expect(partial).toMatchObject({ opened: 1, missing: 1 });
    expect(app.toast).toHaveBeenCalledWith("1 items were not found and were skipped", "warn");

    // Update captures the current window (now 3 groups), rename and delete.
    const updated = (await app.exec("workspace.update", { id: saved.id })).value as Workspace;
    expect(updated.groups.length).toBeGreaterThanOrEqual(3);
    const renamed = (await app.exec("workspace.rename", { id: saved.id, name: "Renamed" }))
      .value as Workspace;
    expect(renamed.name).toBe("Renamed");
    expect(app.workspaces().list().map((item) => item.name)).toEqual(["Renamed"]);
    expect((await app.exec("workspace.delete", { id: saved.id })).ok).toBe(true);
    expect(app.workspaces().list()).toHaveLength(0);
  });

  it("exports and imports workspace JSON and respects the default open mode", async () => {
    const mock = mockFileGlobals();
    try {
      const app = await createApp();
      const group = (await app.exec("group.create", { name: "Exportable", bindActive: false }))
        .value as Group;
      await app.exec("group.bindTab", { tabId: "t1", groupId: group.id });
      const saved = (await app.exec("workspace.save", { name: "Export WS" })).value as Workspace;

      const exported = await app.exec("workspace.export", { id: saved.id });
      expect(exported.ok).toBe(true);
      const path = (exported.value as { path: string }).path;
      expect(path).toMatch(/\/data\/group-tab\/workspaces\/Export_WS-.*\.json$/);
      const text = mock.files.get(path) ?? "";
      const parsed = JSON.parse(text);
      expect(parsed).toMatchObject({ kind: "grouptab-workspace", formatVersion: 1 });
      expect(parsed.workspace.groups).toHaveLength(1);

      const imported = (await app.exec("workspace.import", { json: text })).value as Workspace;
      expect(imported.name).toBe("Export WS (2)");
      expect(imported.groups).toHaveLength(1);
      expect(app.workspaces().list()).toHaveLength(2);

      const bad = await app.exec("workspace.import", { json: "{" });
      expect(bad.ok).toBe(false);

      // Default open mode "replace" is used when no explicit mode is passed.
      await app.exec("workspace.setOpenMode", { mode: "replace" });
      const opened = (await app.exec("workspace.open", { id: imported.id })).value as {
        mode: string;
        opened: number;
      };
      expect(opened.mode).toBe("replace");
      expect(opened.opened).toBe(1);
    } finally {
      mock.restore();
    }
  });

  it("exports and imports read-only shared workspaces and blocks update/rename", async () => {
    const mock = mockFileGlobals();
    try {
      const app = await createApp();
      const group = (await app.exec("group.create", { name: "Shared", bindActive: false }))
        .value as Group;
      await app.exec("group.bindTab", { tabId: "t1", groupId: group.id });
      const saved = (await app.exec("workspace.save", { name: "Shared WS" })).value as Workspace;

      const exported = await app.exec("workspace.exportShared", { id: saved.id });
      expect(exported.ok).toBe(true);
      const path = (exported.value as { path: string }).path;
      expect(path).toMatch(/\/data\/group-tab\/workspaces\/Shared_WS-shared-.*\.json$/);
      const text = mock.files.get(path) ?? "";
      const parsed = JSON.parse(text);
      expect(parsed).toMatchObject({
        kind: "grouptab-shared-workspace",
        formatVersion: 1,
        readOnly: true,
      });
      expect(parsed.workspace.groups).toHaveLength(1);

      const imported = (await app.exec("workspace.importShared", { json: text }))
        .value as Workspace;
      expect(imported.readOnly).toBe(true);
      expect(imported.name).toBe("Shared WS (2)");
      expect(imported.groups).toHaveLength(1);
      expect((await app.exec("workspace.update", { id: imported.id })).ok).toBe(false);
      expect(
        (await app.exec("workspace.rename", { id: imported.id, name: "Changed" })).ok,
      ).toBe(false);

      // The generic Import button also recognises a shared package.
      const genericImport = (await app.exec("workspace.import", { json: text }))
        .value as Workspace;
      expect(genericImport.readOnly).toBe(true);

      const bad = await app.exec("workspace.importShared", {
        json: JSON.stringify({ kind: "grouptab-workspace", workspace: { name: "x", groups: [] } }),
      });
      expect(bad.ok).toBe(false);
    } finally {
      mock.restore();
    }
  });
});

describe("recovery-center feature", () => {
  it("captures snapshots, restores them (reopening missing item tabs) and enforces the limit", async () => {
    const app = await createApp();
    const group = (await app.exec("group.create", { name: "Recover", bindActive: false }))
      .value as Group;
    await app.exec("group.bindTab", { tabId: "t1", groupId: group.id });
    await app.exec("group.bindTab", { tabId: "t2", groupId: group.id });

    const snap = (await app.exec("recovery.snapshot", {})).value as SnapshotMeta;
    expect(snap).toMatchObject({ kind: "manual", groups: 1, bindings: 2, windows: 1 });
    expect(app.toast).toHaveBeenCalledWith("Snapshot saved", "info");

    await app.exec("group.close", { groupId: group.id });
    expect(app.groups().getWindowSnapshot("w1").bindings).toHaveLength(0);
    expect(app.recovery().listHistory()[0]?.kind).toBe("group-close");

    const restored = (await app.exec("recovery.restoreSnapshot", { id: snap.id })).value as {
      groups: number;
      bindings: number;
      opened: number;
      missing: number;
    };
    expect(restored).toMatchObject({ groups: 1, bindings: 2, opened: 2, missing: 0 });
    const view = app.groups().getWindowSnapshot("w1").groups.find((item) => item.group.id === group.id);
    expect(view?.members).toHaveLength(2);
    // A pre-restore snapshot was captured before restoring.
    expect(app.recovery().list().some((meta) => meta.kind === "pre-restore")).toBe(true);

    // Limit: keep only 2 snapshots.
    await app.exec("recovery.setLimit", { limit: 2 });
    await app.exec("recovery.snapshot", {});
    await app.exec("recovery.snapshot", {});
    expect(app.recovery().list()).toHaveLength(2);
    const newest = app.recovery().list()[0]!;
    expect((await app.exec("recovery.removeSnapshot", { id: newest.id })).ok).toBe(true);
    expect(app.recovery().list()).toHaveLength(1);
  });

  it("restores closed and deleted groups from history", async () => {
    const app = await createApp();
    const group = (await app.exec("group.create", { name: "History", bindActive: false }))
      .value as Group;
    await app.exec("group.bindTab", { tabId: "t1", groupId: group.id });
    await app.exec("group.bindTab", { tabId: "t2", groupId: group.id });
    await app.exec("group.close", { groupId: group.id });
    expect(app.groups().getWindowSnapshot("w1").bindings).toHaveLength(0);

    const closeEntry = app.recovery().listHistory()[0]!;
    const restoredClose = (await app.exec("recovery.restoreHistory", { entryId: closeEntry.id }))
      .value as { kind: string; restored: number; missing: number };
    expect(restoredClose).toMatchObject({ kind: "group-close", restored: 2, missing: 0 });
    expect(app.groups().getWindowSnapshot("w1").bindings).toHaveLength(2);

    await app.exec("group.delete", { groupId: group.id });
    expect(app.groups().getGroup(group.id)).toBeUndefined();
    const deleteEntry = app.recovery().listHistory().find((entry) => entry.kind === "group-delete");
    expect(deleteEntry).toBeDefined();
    const restoredDelete = (
      await app.exec("recovery.restoreHistory", { entryId: deleteEntry!.id })
    ).value as { kind: string; restored: number };
    expect(restoredDelete).toMatchObject({ kind: "group-delete", restored: 2 });
    const snapshot = app.groups().getWindowSnapshot("w1");
    expect(snapshot.groups.find((item) => item.group.name === "History")?.members).toHaveLength(2);

    // History entry can be removed and history cleared.
    expect((await app.exec("recovery.removeHistory", { entryId: closeEntry.id })).ok).toBe(true);
    expect(app.recovery().listHistory().some((entry) => entry.id === closeEntry.id)).toBe(false);
    expect((await app.exec("recovery.clearHistory", {})).ok).toBe(true);
    expect(app.recovery().listHistory()).toHaveLength(0);
  });

  it("detects a previous crash via the session marker and cleans up on shutdown", async () => {
    const mock = mockFileGlobals();
    try {
      mock.files.set("/data/group-tab/session.json", "{}");
      const app = await createApp();
      expect(app.recovery().hasCrash()).toBe(true);
      expect(mock.files.has("/data/group-tab/session.json")).toBe(true);
      await app.events.emit("app:ready", {});
      expect(app.toast).toHaveBeenCalledWith(
        "Last session ended unexpectedly. Open Recovery center to restore a snapshot.",
        "warn",
      );

      await app.events.emitAsync("app:shutdown", { reason: 0 });
      expect(mock.files.has("/data/group-tab/session.json")).toBe(false);
      expect(app.recovery().list().some((meta) => meta.kind === "shutdown")).toBe(true);
    } finally {
      mock.restore();
    }
  });

  it("keeps working when recovery-center is disabled (workspaces skip snapshots)", async () => {
    const app = await createApp();
    const group = (await app.exec("group.create", { name: "NoRecovery", bindActive: false }))
      .value as Group;
    await app.exec("group.bindTab", { tabId: "t1", groupId: group.id });
    const saved = (await app.exec("workspace.save", { name: "WS" })).value as Workspace;
    expect(await app.manager.disable("recovery-center")).toBe(true);
    expect(app.services.has("snapshots")).toBe(false);
    const opened = await app.exec("workspace.open", { id: saved.id, mode: "append" });
    expect(opened.ok).toBe(true);
    expect((opened.value as { opened: number }).opened).toBe(1);
  });
});

describe("reading-queue feature", () => {
  it("tracks status per item, reports group progress and jumps to the next unread tab", async () => {
    const app = await createApp();
    const group = (await app.exec("group.create", { name: "Queue", bindActive: false }))
      .value as Group;
    await app.exec("group.bindTab", { tabId: "t1", groupId: group.id });
    await app.exec("group.bindTab", { tabId: "t2", groupId: group.id });

    // t1 is selected in the fake window; adding the current tab tracks item 100.
    const added = (await app.exec("reading.addCurrent", {})).value as {
      itemID: number;
      status: string;
    };
    expect(added).toMatchObject({ itemID: 100, status: "to-read" });
    expect(app.toast).toHaveBeenCalledWith("Added to reading queue", "info");

    let progress = app.reading().groupProgress("w1", group.id);
    expect(progress).toMatchObject({ total: 2, done: 0, reading: 0, toRead: 2 });

    await app.exec("reading.setStatus", { itemID: 100, status: "reading" });
    progress = app.reading().groupProgress("w1", group.id);
    expect(progress).toMatchObject({ total: 2, done: 0, reading: 1, toRead: 1 });
    expect(progress.next).toMatchObject({ tabId: "t1", itemID: 100, status: "reading" });

    // "next" prefers a "reading" item even when another tab is selected.
    await app.tabPort.select("w1", "t2");
    const next1 = (await app.exec("reading.next", { groupId: group.id })).value as {
      tabId: string;
      itemID: number;
    };
    expect(next1).toMatchObject({ tabId: "t1", itemID: 100 });
    expect(app.tabPort.getSelectedTabId("w1")).toBe("t1");

    await app.exec("reading.setStatus", { itemID: 100, status: "done" });
    const next2 = (await app.exec("reading.next", {})).value as { tabId: string; itemID: number };
    expect(next2).toMatchObject({ tabId: "t2", itemID: 200 });
    expect(app.tabPort.getSelectedTabId("w1")).toBe("t2");

    // Cycle status to-read -> reading -> done.
    await app.exec("reading.cycleStatus", { itemID: 200 });
    expect(app.reading().get(200)).toBe("reading");
    await app.exec("reading.cycleStatus", { itemID: 200 });
    expect(app.reading().get(200)).toBe("done");
    progress = app.reading().groupProgress("w1", group.id);
    expect(progress).toMatchObject({ total: 2, done: 2, reading: 0, toRead: 0 });
    expect(progress.next).toBeUndefined();

    const none = await app.exec("reading.next", {});
    expect(none.ok).toBe(true);
    expect(none.value).toBeNull();
    expect(app.toast).toHaveBeenCalledWith("Nothing left to read", "info");

    expect((await app.exec("reading.remove", { itemID: 100 })).ok).toBe(true);
    expect(app.reading().list().map((entry) => entry.itemID)).toEqual([200]);
    expect(app.stateStore.peek().ext["reading-queue"]?.data).toBeTruthy();

    // Disabling the feature removes its commands and service.
    expect(await app.manager.disable("reading-queue")).toBe(true);
    expect(app.registry.has("commands", "reading.next")).toBe(false);
    expect(app.services.has("readingQueue")).toBe(false);
  });
});
