import type { Capabilities, Disposable } from "../kernel/contracts";
import type {
  StateFile,
  TabHint,
  TabId,
  TabKind,
  TabSnapshot,
  WindowId,
} from "./domain/types";

export interface OpenTabSpec {
  kind: TabKind;
  itemID?: number;
  title?: string;
  /** Open in the background without selecting the tab (default true). */
  background?: boolean;
}

export interface ItemInfo {
  itemID: number;
  title: string;
  year?: number;
  dateAdded?: string;
  itemType?: string;
}

export interface ItemFacts {
  itemID: number;
  itemType?: string;
  title: string;
  authors: string[];
  year?: number;
  publication?: string;
  tags: string[];
  collectionIDs: number[];
  collectionNames: string[];
  hasAnnotations: boolean;
}

/**
 * Read-only item metadata used by workspaces, reading queue, sorting and
 * rules. Never mutates Zotero items.
 */
export interface ItemPort {
  exists(itemID: number): boolean;
  getInfo(itemID: number): ItemInfo | undefined;
  getFacts(itemID: number): Promise<ItemFacts | undefined>;
}

export interface OpenTarget {
  /** Attachment (reader) or note item id that will be opened in a tab. */
  itemID: number;
  kind: "reader" | "note";
  title: string;
}

export interface SelectedCollection {
  id: number;
  name: string;
}

export interface CreateCollectionResult {
  id: number;
  name: string;
  added: number;
}

/**
 * Read-only library access for batch open, rules and organize features:
 * current selection, current collection and resolving an item to its
 * openable attachment/note target. Never mutates library data.
 */
export interface LibraryPort {
  getSelectedItemIDs(windowId: WindowId): Promise<number[]>;
  getSelectedCollection(windowId: WindowId): Promise<SelectedCollection | null>;
  getCollectionInfo(collectionID: number): Promise<SelectedCollection | null>;
  getCollectionItemIDs(collectionID: number): Promise<number[]>;
  resolveOpenTarget(itemID: number): Promise<OpenTarget | null>;
  /** Resolves an attachment/annotation to its top-level parent item for collection membership. */
  resolveTopLevelItemID(itemID: number): Promise<number | undefined>;
  /** Creates a collection with the given items; rolls back the collection on failure. */
  createCollection(name: string, itemIDs: number[]): Promise<CreateCollectionResult | null>;
  /** Adds missing items to an existing collection in a transaction; never removes items. */
  addItemsToCollection(collectionID: number, itemIDs: number[]): Promise<{ added: number } | null>;
  /** Creates a standalone Zotero note and returns its item id. */
  createNote(options: { title?: string; html?: string }): Promise<number | undefined>;
}

export interface WindowRef {
  windowId: WindowId;
  window: Window;
}

export interface TabChangeEvent {
  kind: "notifier" | "internal";
  detail?: string;
}

/**
 * The only boundary allowed to touch Zotero_Tabs, `_tabs`, and tab bar DOM.
 * Business logic and features depend on this port instead.
 */
export interface TabPort {
  readonly capabilities: Capabilities;
  listWindows(): WindowRef[];
  getWindow(windowId: WindowId): Window | undefined;
  getWindowId(window: Window): WindowId;
  listTabs(windowId: WindowId): TabSnapshot[];
  getSelectedTabId(windowId: WindowId): TabId | null;
  select(windowId: WindowId, tabId: TabId): Promise<void>;
  close(windowId: WindowId, tabIds: TabId[]): Promise<void>;
  /**
   * Opens a reader/note tab for an existing item and resolves with the new
   * tab id (or undefined when Zotero did not open one).
   */
  openTab(windowId: WindowId, spec: OpenTabSpec): Promise<TabId | undefined>;
  /** Moves a tab so that its final index in Zotero_Tabs._tabs equals targetIndex. */
  moveToIndex(windowId: WindowId, tabId: TabId, targetIndex: number): Promise<void>;
  setGroupHint(windowId: WindowId, tabId: TabId, hint: TabHint | null): void;
  undoClose(windowId: WindowId): Promise<void>;
  onTabsChanged(listener: (event: TabChangeEvent) => void): Disposable;
  /**
   * Native visual collapse: hide member tabs and keep the given placeholder
   * tabs as fixed-width invisible slots (optional; the default collapse
   * feature hides every member and shows its pill in the menu bar instead).
   */
  hideTabs(windowId: WindowId, hiddenTabIds: TabId[], placeholderTabIds?: TabId[]): boolean;
  clearHiddenTabs(windowId: WindowId): void;
  /**
   * Zotero 10 may unload reader/note tabs to save memory ("reader-unloaded" /
   * "note-unloaded") and recreate their content only when selected. The hover
   * preview calls this to load such a tab in the background (without selecting
   * it) and returns whether its content is now available. Optional so simpler
   * test doubles and older hosts keep working.
   */
  prepareTabPreview?(windowId: WindowId, tabId: TabId): Promise<boolean>;
}

export interface StateLoadResult {
  data: unknown | null;
  source: "main" | "backup" | "none";
  error?: string;
}

export interface StatePersistencePort {
  load(): Promise<StateLoadResult>;
  save(state: StateFile): Promise<void>;
  snapshot(kind: string, id: string, data: unknown): Promise<string | null>;
}

export interface PrefsPort {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  subscribe(key: string, listener: (value: unknown) => void): Disposable;
}

export interface ClockPort {
  now(): number;
}

export interface IdGeneratorPort {
  next(prefix?: string): string;
}
