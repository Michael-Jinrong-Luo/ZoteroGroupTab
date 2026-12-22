import type {
  CreateCollectionResult,
  ItemFacts,
  ItemInfo,
  ItemPort,
  LibraryPort,
  OpenTabSpec,
  OpenTarget,
  SelectedCollection,
  StateLoadResult,
  StatePersistencePort,
  PrefsPort,
  TabPort,
  TabChangeEvent,
  WindowRef,
} from "../../src/core/ports";
import type {
  StateFile,
  TabHint,
  TabId,
  TabKind,
  TabSnapshot,
  WindowId,
} from "../../src/core/domain/types";
import type { Capabilities, Disposable } from "../../src/kernel/contracts";
import { toDisposable } from "../../src/kernel/disposables";
import { Logger } from "../../src/kernel/logger";

export interface FakeTab {
  id: string;
  type: string;
  title: string;
  itemID?: number;
  data: Record<string, any>;
}

export interface FakeWindowState {
  tabs: FakeTab[];
  selectedId: string | null;
  hidden: string[];
  placeholders: string[];
}

/**
 * In-memory TabPort double. Mirrors Zotero_Tabs semantics that matter for the
 * domain: index 0 is pinned and immovable, moveToIndex uses final index,
 * close removes tabs and pushes them onto an undo stack.
 */
export class FakeTabPort implements TabPort {
  capabilities: Capabilities = {
    tabDataPersist: true,
    hideTabs: true,
    moveTabs: true,
    menuManager: true,
    sessionUndoClose: true,
    ftl: true,
    multiWindow: true,
  };
  readonly windows = new Map<WindowId, FakeWindowState>();
  /** Undo history: each entry is one close() call with all tabs it closed. */
  readonly closed: Array<{ windowId: WindowId; tabs: Array<{ tab: FakeTab; index: number }> }> = [];
  hideCalls = 0;
  clearCalls = 0;
  readonly openCalls: Array<{ windowId: WindowId; spec: OpenTabSpec }> = [];
  readonly unopenableItemIds = new Set<number>();
  private nextOpenedId = 0;
  private readonly listeners = new Set<(event: TabChangeEvent) => void>();

  addWindow(windowId: WindowId): void {
    this.windows.set(windowId, {
      tabs: [{ id: "zotero-pane", type: "library", title: "Zotero", data: {} }],
      selectedId: "zotero-pane",
      hidden: [],
      placeholders: [],
    });
  }

  addTab(windowId: WindowId, tab: Partial<FakeTab> & { id: string }): FakeTab {
    const state = this.windows.get(windowId);
    if (!state) {
      throw new Error(`No window ${windowId}`);
    }
    const full: FakeTab = {
      id: tab.id,
      type: tab.type ?? "reader",
      title: tab.title ?? tab.id,
      ...(tab.itemID !== undefined ? { itemID: tab.itemID } : {}),
      data: tab.data ?? {},
    };
    state.tabs.push(full);
    return full;
  }

  tabsOf(windowId: WindowId): FakeTab[] {
    return this.windows.get(windowId)?.tabs ?? [];
  }

  hiddenOf(windowId: WindowId): string[] {
    return this.windows.get(windowId)?.hidden ?? [];
  }

  placeholdersOf(windowId: WindowId): string[] {
    return this.windows.get(windowId)?.placeholders ?? [];
  }

  emitChanged(detail?: string): void {
    for (const listener of [...this.listeners]) {
      listener({ kind: "internal", ...(detail ? { detail } : {}) });
    }
  }

  listWindows(): WindowRef[] {
    return [...this.windows.keys()].map((windowId) => ({
      windowId,
      window: { name: windowId } as unknown as Window,
    }));
  }

  getWindow(windowId: WindowId): Window | undefined {
    return this.windows.has(windowId) ? ({ name: windowId } as unknown as Window) : undefined;
  }

  getWindowId(window: Window): WindowId {
    return (window as unknown as { name: string }).name;
  }

  listTabs(windowId: WindowId): TabSnapshot[] {
    const state = this.windows.get(windowId);
    if (!state) {
      return [];
    }
    return state.tabs.map((tab, index) => {
      const baseType = tab.type.split("-")[0] ?? tab.type;
      const kind: TabKind =
        baseType === "reader" ? "reader" : baseType === "note" ? "note" : "library";
      const hint = (tab.data.groupTab ?? null) as TabHint | null;
      return {
        tabId: tab.id,
        kind,
        rawType: tab.type,
        ...(tab.itemID !== undefined ? { itemID: tab.itemID } : {}),
        title: tab.title,
        pinned: index === 0,
        selected: state.selectedId === tab.id,
        hint,
        index,
      };
    });
  }

  getSelectedTabId(windowId: WindowId): TabId | null {
    return this.windows.get(windowId)?.selectedId ?? null;
  }

  async select(windowId: WindowId, tabId: TabId): Promise<void> {
    const state = this.windows.get(windowId);
    if (state) {
      state.selectedId = tabId;
    }
  }

  async close(windowId: WindowId, tabIds: TabId[]): Promise<void> {
    const state = this.windows.get(windowId);
    if (!state) {
      return;
    }
    const entry: Array<{ tab: FakeTab; index: number }> = [];
    for (const tabId of tabIds) {
      const index = state.tabs.findIndex((tab) => tab.id === tabId);
      if (index <= 0) {
        continue;
      }
      const [tab] = state.tabs.splice(index, 1);
      if (tab) {
        entry.push({ tab, index });
      }
    }
    if (entry.length) {
      this.closed.push({ windowId, tabs: entry });
    }
    if (state.selectedId && !state.tabs.some((tab) => tab.id === state.selectedId)) {
      state.selectedId = state.tabs[state.tabs.length - 1]?.id ?? null;
    }
    this.emitChanged("close");
  }

  async openTab(windowId: WindowId, spec: OpenTabSpec): Promise<TabId | undefined> {
    this.openCalls.push({ windowId, spec });
    const state = this.windows.get(windowId);
    if (!state || spec.kind === "library" || spec.itemID === undefined) {
      return undefined;
    }
    if (this.unopenableItemIds.has(spec.itemID)) {
      return undefined;
    }
    this.nextOpenedId += 1;
    const id = `opened-${this.nextOpenedId}`;
    state.tabs.push({
      id,
      type: spec.kind,
      title: spec.title ?? `Item ${spec.itemID}`,
      itemID: spec.itemID,
      data: {},
    });
    if (spec.background === false) {
      state.selectedId = id;
    }
    this.emitChanged("openTab");
    return id;
  }

  async moveToIndex(windowId: WindowId, tabId: TabId, targetIndex: number): Promise<void> {
    const state = this.windows.get(windowId);
    if (!state) {
      return;
    }
    const current = state.tabs.findIndex((tab) => tab.id === tabId);
    if (current <= 0) {
      return;
    }
    const maxIndex = Math.max(1, state.tabs.length - 1);
    const desired = Math.max(1, Math.min(targetIndex, maxIndex));
    if (desired === current) {
      return;
    }
    const [tab] = state.tabs.splice(current, 1);
    if (tab) {
      state.tabs.splice(desired, 0, tab);
    }
    this.emitChanged("move");
  }

  setGroupHint(windowId: WindowId, tabId: TabId, hint: TabHint | null): void {
    const tab = this.windows.get(windowId)?.tabs.find((item) => item.id === tabId);
    if (!tab) {
      return;
    }
    if (hint) {
      tab.data.groupTab = { ...hint };
    } else {
      delete tab.data.groupTab;
    }
  }

  async undoClose(windowId: WindowId): Promise<void> {
    const state = this.windows.get(windowId);
    if (!state) {
      return;
    }
    const entry = this.closed.pop();
    if (!entry || entry.windowId !== windowId) {
      return;
    }
    // Reinsert in ascending index order so positions match the original layout.
    for (const item of [...entry.tabs].sort((a, b) => a.index - b.index)) {
      const index = Math.max(1, Math.min(item.index, state.tabs.length));
      state.tabs.splice(index, 0, item.tab);
    }
    this.emitChanged("undoClose");
  }

  onTabsChanged(listener: (event: TabChangeEvent) => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  hideTabs(windowId: WindowId, hiddenTabIds: TabId[], placeholderTabIds: TabId[] = []): boolean {
    const state = this.windows.get(windowId);
    if (!state) {
      return false;
    }
    this.hideCalls += 1;
    state.hidden = [...hiddenTabIds];
    state.placeholders = [...placeholderTabIds];
    return true;
  }

  clearHiddenTabs(windowId: WindowId): void {
    const state = this.windows.get(windowId);
    if (state) {
      this.clearCalls += 1;
      state.hidden = [];
      state.placeholders = [];
    }
  }
}

export class FakeItemPort implements ItemPort {
  readonly items = new Map<number, ItemInfo>();
  readonly facts = new Map<number, ItemFacts>();

  addItem(info: ItemInfo): void {
    this.items.set(info.itemID, info);
  }

  setFacts(facts: ItemFacts): void {
    this.facts.set(facts.itemID, facts);
  }

  removeItem(itemID: number): void {
    this.items.delete(itemID);
    this.facts.delete(itemID);
  }

  exists(itemID: number): boolean {
    return this.items.has(itemID);
  }

  getInfo(itemID: number): ItemInfo | undefined {
    return this.items.get(itemID);
  }

  async getFacts(itemID: number): Promise<ItemFacts | undefined> {
    const explicit = this.facts.get(itemID);
    if (explicit) {
      return explicit;
    }
    const info = this.items.get(itemID);
    if (!info) {
      return undefined;
    }
    return {
      itemID,
      title: info.title,
      authors: [],
      tags: [],
      collectionIDs: [],
      collectionNames: [],
      hasAnnotations: false,
      ...(info.year !== undefined ? { year: info.year } : {}),
      ...(info.itemType !== undefined ? { itemType: info.itemType } : {}),
    };
  }
}

export class FakeLibraryPort implements LibraryPort {
  selectedItemIDs: number[] = [];
  selectedCollection: SelectedCollection | null = null;
  readonly collections = new Map<number, number[]>();
  readonly collectionNames = new Map<number, string>();
  readonly targets = new Map<number, OpenTarget | null>();
  readonly parents = new Map<number, number>();
  failCollectionCreate = false;
  failCollectionAdd = false;
  onNoteCreated?: (id: number, title: string) => void;
  private nextCollectionID = 500;
  private nextNoteID = 9000;

  setTarget(itemID: number, target: OpenTarget | null): void {
    this.targets.set(itemID, target);
  }

  addCollection(id: number, name: string, itemIDs: number[] = []): void {
    this.collections.set(id, [...itemIDs]);
    this.collectionNames.set(id, name);
  }

  async getSelectedItemIDs(_windowId: WindowId): Promise<number[]> {
    return [...this.selectedItemIDs];
  }

  async getSelectedCollection(_windowId: WindowId): Promise<SelectedCollection | null> {
    return this.selectedCollection;
  }

  async getCollectionInfo(collectionID: number): Promise<SelectedCollection | null> {
    if (!this.collections.has(collectionID) && !this.collectionNames.has(collectionID)) {
      return null;
    }
    return {
      id: collectionID,
      name: this.collectionNames.get(collectionID) ?? `Collection ${collectionID}`,
    };
  }

  async getCollectionItemIDs(collectionID: number): Promise<number[]> {
    return [...(this.collections.get(collectionID) ?? [])];
  }

  async resolveOpenTarget(itemID: number): Promise<OpenTarget | null> {
    if (this.targets.has(itemID)) {
      return this.targets.get(itemID) ?? null;
    }
    return null;
  }

  async resolveTopLevelItemID(itemID: number): Promise<number | undefined> {
    return this.parents.get(itemID) ?? itemID;
  }

  async createCollection(
    name: string,
    itemIDs: number[],
  ): Promise<CreateCollectionResult | null> {
    if (this.failCollectionCreate) {
      return null;
    }
    this.nextCollectionID += 1;
    const id = this.nextCollectionID;
    const unique = [...new Set(itemIDs)];
    this.collections.set(id, unique);
    this.collectionNames.set(id, name);
    return { id, name, added: unique.length };
  }

  async addItemsToCollection(
    collectionID: number,
    itemIDs: number[],
  ): Promise<{ added: number } | null> {
    if (this.failCollectionAdd || !this.collections.has(collectionID)) {
      return null;
    }
    const current = this.collections.get(collectionID)!;
    const before = new Set(current);
    const toAdd = [...new Set(itemIDs)].filter((id) => !before.has(id));
    current.push(...toAdd);
    return { added: toAdd.length };
  }

  async createNote(options: { title?: string; html?: string }): Promise<number | undefined> {
    this.nextNoteID += 1;
    const id = this.nextNoteID;
    this.onNoteCreated?.(id, options.title ?? "Project note");
    return id;
  }
}

export class MemoryPersistence implements StatePersistencePort {
  data: StateFile | null = null;
  saves = 0;
  failNext = 0;
  lastError: string | undefined;

  async load(): Promise<StateLoadResult> {
    if (!this.data) {
      return { data: null, source: "none" };
    }
    return { data: JSON.parse(JSON.stringify(this.data)), source: "main" };
  }

  async save(state: StateFile): Promise<void> {
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new Error("disk full");
    }
    this.saves += 1;
    this.data = JSON.parse(JSON.stringify(state));
  }

  async snapshot(kind: string, id: string): Promise<string | null> {
    return `${kind}-${id}`;
  }
}

export class MemoryPrefs implements PrefsPort {
  readonly values = new Map<string, unknown>();
  private readonly listeners = new Map<string, Set<(value: unknown) => void>>();

  get(key: string): unknown {
    return this.values.get(key);
  }

  set(key: string, value: unknown): void {
    this.values.set(key, value);
    for (const listener of [...(this.listeners.get(key) ?? [])]) {
      listener(value);
    }
  }

  subscribe(key: string, listener: (value: unknown) => void): Disposable {
    const set = this.listeners.get(key) ?? new Set();
    set.add(listener);
    this.listeners.set(key, set);
    return toDisposable(() => set.delete(listener));
  }
}

export function createTestLogger(): Logger {
  return new Logger({
    baseDir: "/data/group-tab",
    logDir: "/data/group-tab/logs",
    level: "error",
    consoleSink: () => undefined,
  });
}

export interface FakeMenuEntry {
  menuData: Record<string, any>;
  state: { visible: boolean; enabled: boolean };
  ctx: Record<string, any>;
  menuElem: Record<string, any>;
}

/**
 * Minimal stand-in for `Zotero.MenuManager` mirroring the behavior our adapter
 * depends on: validation shallow-copies menu data, replaces entries in the
 * caller's menus array, namespaces the key, keeps the shared child array of
 * submenus, and passes a wrapped context to hooks.
 */
export class FakeMenuManager {
  readonly registered = new Map<string, Record<string, any>>();
  private counter = 0;

  registerMenu(options: Record<string, any>): string | false {
    if (
      !options ||
      typeof options.menuID !== "string" ||
      typeof options.pluginID !== "string" ||
      typeof options.target !== "string" ||
      !Array.isArray(options.menus) ||
      options.menus.length === 0
    ) {
      return false;
    }
    const mainKey = `${options.pluginID}-${options.menuID}`;
    if (this.registered.has(mainKey)) {
      return false;
    }
    const validate = (item: Record<string, any>): Record<string, any> => {
      this.counter += 1;
      const copy: Record<string, any> = {
        ...item,
        _key: `zotero-custom-menu-${this.counter}`,
        _mainKey: mainKey,
      };
      if (item.menus) {
        // Zotero's shallow copy keeps the same array reference.
        copy.menus = item.menus;
      }
      return copy;
    };
    const menus = options.menus.map((item: Record<string, any>) => validate(item));
    for (let index = 0; index < options.menus.length; index += 1) {
      options.menus[index] = menus[index];
    }
    this.registered.set(mainKey, { ...options, menus });
    return mainKey;
  }

  unregisterMenu(key: string): boolean {
    return this.registered.delete(key);
  }

  forTarget(target: string): Array<Record<string, any>> {
    return [...this.registered.values()].filter((entry) => entry.target === target);
  }

  /** Simulates opening a popup: runs every top-level onShowing hook. */
  open(
    target: string,
    getContext: () => Record<string, unknown>,
    ownerGlobal: unknown,
  ): FakeMenuEntry[] {
    const menus = this.forTarget(target).flatMap(
      (entry) => entry.menus as Array<Record<string, any>>,
    );
    const entries = menus.map((menuData) => this.createEntry(menuData, getContext, ownerGlobal));
    for (const entry of entries) {
      entry.menuData.onShowing?.({}, entry.ctx);
    }
    return entries;
  }

  /** Simulates opening a submenu: creates children and runs their onShowing. */
  openSubmenu(
    submenu: FakeMenuEntry,
    getContext: () => Record<string, unknown>,
    ownerGlobal: unknown,
  ): FakeMenuEntry[] {
    const children = (submenu.menuData.menus ?? []) as Array<Record<string, any>>;
    return children.map((child) => {
      const entry = this.createEntry(child, getContext, ownerGlobal);
      child.onShowing?.({}, entry.ctx);
      return entry;
    });
  }

  private createEntry(
    menuData: Record<string, any>,
    getContext: () => Record<string, unknown>,
    ownerGlobal: unknown,
  ): FakeMenuEntry {
    const state = { visible: menuData.hidden !== true, enabled: true };
    const attributes = new Map<string, string>();
    const menuElem: Record<string, any> = {
      ownerGlobal,
      ownerDocument: { defaultView: ownerGlobal },
      menuData,
      state,
      setAttribute: (name: string, value: string) => {
        attributes.set(name, String(value));
      },
      getAttribute: (name: string) => attributes.get(name) ?? null,
    };
    const ctx: Record<string, any> = {
      ...getContext(),
      menuElem,
      setVisible: (visible: boolean) => {
        state.visible = visible;
      },
      setEnabled: (enabled: boolean) => {
        state.enabled = enabled;
      },
      setL10nArgs: (args: string) => {
        menuData.l10nArgs = args;
      },
    };
    return { menuData, state, ctx, menuElem };
  }
}
