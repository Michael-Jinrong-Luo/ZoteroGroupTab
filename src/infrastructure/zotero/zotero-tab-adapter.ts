import type { OpenTabSpec, TabPort, TabChangeEvent, WindowRef } from "../../core/ports";
import type { Capabilities, Disposable } from "../../kernel/contracts";
import type { TabHint, TabId, TabKind, TabSnapshot, WindowId } from "../../core/domain/types";
import { toDisposable } from "../../kernel/disposables";

function cssAttr(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * Zotero 9/10 tab adapter. This is the only file that reads `Zotero_Tabs._tabs`,
 * calls `Zotero_Tabs` mutators, or injects per-tab visibility CSS.
 *
 * M0 findings encoded here:
 * - Zotero_Tabs has no windowID: window ids are allocated by this adapter.
 * - The first tab (zotero-pane / index 0) is pinned and cannot move or close.
 * - `move(id, newIndex)` uses "insert before original index" semantics when
 *   moving right; `moveToIndex` converts a desired final index accordingly.
 */
export class ZoteroTabAdapter implements TabPort {
  readonly capabilities: Capabilities;
  private readonly windowIds = new WeakMap<Window, WindowId>();
  private readonly windowsById = new Map<WindowId, Window>();
  private readonly listeners = new Set<(event: TabChangeEvent) => void>();
  private readonly visibilityStyles = new Map<WindowId, HTMLElement>();
  /** Tabs currently being woken for a hover preview (windowId + tabId keys). */
  private readonly previewLoading = new Set<string>();
  private windowCounter = 0;
  private observerId: string | undefined;
  private disposed = false;

  constructor() {
    this.capabilities = {
      tabDataPersist: true,
      hideTabs: false,
      moveTabs: true,
      menuManager: false,
      sessionUndoClose: true,
      ftl: true,
      multiWindow: true,
    };
    this.refreshCapabilities();
    this.registerNotifier();
  }

  getWindowId(window: Window): WindowId {
    const existing = this.windowIds.get(window);
    if (existing) {
      this.windowsById.set(existing, window);
      return existing;
    }
    this.windowCounter += 1;
    const id = `w${this.windowCounter}`;
    this.windowIds.set(window, id);
    this.windowsById.set(id, window);
    return id;
  }

  getWindow(windowId: WindowId): Window | undefined {
    return this.windowsById.get(windowId);
  }

  unregisterWindow(window: Window): void {
    const id = this.windowIds.get(window);
    if (!id) {
      return;
    }
    this.clearHiddenTabs(id);
    this.windowsById.delete(id);
  }

  listWindows(): WindowRef[] {
    let windows: Window[] = [];
    try {
      windows = (Zotero.getMainWindows?.() ?? []) as Window[];
    } catch {
      windows = [];
    }
    return windows
      .filter((win) => Boolean(win?.document))
      .map((window) => ({ windowId: this.getWindowId(window), window }));
  }

  listTabs(windowId: WindowId): TabSnapshot[] {
    const win = this.windowsById.get(windowId);
    const api = (win as any)?.Zotero_Tabs;
    if (!win || !api) {
      return [];
    }
    this.detectHideSupport(win);
    const tabs: any[] = Array.isArray(api._tabs) ? api._tabs : [];
    const selectedId = this.getSelectedTabId(windowId);
    return tabs.map((tab, index) => {
      const rawType = String(tab?.type ?? "library");
      // Zotero tab types are "<contentType>" or "<contentType>-<state>"
      // (e.g. note-unloaded, note-loading, reader-unloaded); parseTabType in
      // Zotero splits on "-", so only the first segment identifies the kind.
      const baseType = rawType.split("-")[0] ?? rawType;
      const kind: TabKind = baseType === "reader" ? "reader" : baseType === "note" ? "note" : "library";
      const data = (tab?.data ?? {}) as Record<string, any>;
      const itemID =
        typeof data.itemID === "number" && Number.isFinite(data.itemID) ? data.itemID : undefined;
      const hint = normalizeHint(data.groupTab);
      const snapshot: TabSnapshot = {
        tabId: String(tab?.id ?? ""),
        kind,
        rawType,
        title: String(tab?.title ?? ""),
        pinned: index === 0 || tab?.id === "zotero-pane",
        selected: tab?.id === selectedId,
        hint,
        index,
      };
      if (itemID !== undefined) {
        snapshot.itemID = itemID;
      }
      if (typeof data.icon === "string") {
        snapshot.icon = data.icon;
      }
      return snapshot;
    });
  }

  getSelectedTabId(windowId: WindowId): TabId | null {
    const win = this.windowsById.get(windowId);
    const api = (win as any)?.Zotero_Tabs;
    if (!api) {
      return null;
    }
    const id = api.selectedID ?? api._selectedID ?? null;
    return typeof id === "string" ? id : null;
  }

  async select(windowId: WindowId, tabId: TabId): Promise<void> {
    const api = this.requireApi(windowId);
    if (typeof api.select !== "function") {
      throw new Error("Zotero_Tabs.select is unavailable");
    }
    api.select(tabId);
  }

  async close(windowId: WindowId, tabIds: TabId[]): Promise<void> {
    const api = this.requireApi(windowId);
    if (!tabIds.length) {
      return;
    }
    const tabs: any[] = Array.isArray(api._tabs) ? api._tabs : [];
    const closable = tabIds.filter((id) => {
      const index = tabs.findIndex((tab) => tab.id === id);
      return index > 0;
    });
    if (!closable.length) {
      return;
    }
    api.close(closable);
    this.emitChanged({ kind: "internal", detail: "close" });
  }

  async openTab(windowId: WindowId, spec: OpenTabSpec): Promise<TabId | undefined> {
    const win = this.windowsById.get(windowId);
    if (!win || !spec.itemID || spec.kind === "library") {
      return undefined;
    }
    const before = new Set(this.listTabs(windowId).map((tab) => tab.tabId));
    const options: Record<string, unknown> = {
      openInBackground: spec.background !== false,
      allowDuplicate: true,
    };
    if (spec.title) {
      options.title = spec.title;
    }
    try {
      if (spec.kind === "note") {
        await (Zotero as any).Notes.open(spec.itemID, null, options);
      } else {
        await (Zotero as any).Reader.open(spec.itemID, null, options);
      }
    } catch (error) {
      try {
        Zotero.debug(`Group Tab openTab failed: ${String(error)}`);
      } catch {
        // Ignore debug failures.
      }
      return undefined;
    }
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const fresh = this.listTabs(windowId).find(
        (tab) =>
          !before.has(tab.tabId) &&
          !tab.pinned &&
          tab.kind === spec.kind &&
          (tab.itemID === undefined || tab.itemID === spec.itemID),
      );
      if (fresh) {
        this.emitChanged({ kind: "internal", detail: "openTab" });
        return fresh.tabId;
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    return undefined;
  }

  async moveToIndex(windowId: WindowId, tabId: TabId, targetIndex: number): Promise<void> {
    const api = this.requireApi(windowId);
    const tabs: any[] = Array.isArray(api._tabs) ? api._tabs : [];
    const current = tabs.findIndex((tab) => tab.id === tabId);
    if (current <= 0) {
      return;
    }
    const maxIndex = Math.max(1, tabs.length - 1);
    const desired = Math.max(1, Math.min(targetIndex, maxIndex));
    if (desired === current) {
      return;
    }
    // Zotero_Tabs.move decrements newIndex when moving right, so pass the
    // original-index insertion point to land on the desired final index.
    const arg = desired > current ? desired + 1 : desired;
    api.move(tabId, arg);
    this.emitChanged({ kind: "internal", detail: "move" });
  }

  setGroupHint(windowId: WindowId, tabId: TabId, hint: TabHint | null): void {
    const win = this.windowsById.get(windowId);
    const api = (win as any)?.Zotero_Tabs;
    if (!api || typeof api.setTabData !== "function") {
      return;
    }
    const tabs: any[] = Array.isArray(api._tabs) ? api._tabs : [];
    if (!tabs.some((tab) => tab.id === tabId)) {
      return;
    }
    api.setTabData(tabId, { groupTab: hint });
  }

  async undoClose(windowId: WindowId): Promise<void> {
    const api = this.requireApi(windowId);
    if (typeof api.undoClose !== "function") {
      throw new Error("Zotero_Tabs.undoClose is unavailable");
    }
    await api.undoClose();
    this.emitChanged({ kind: "internal", detail: "undoClose" });
  }

  onTabsChanged(listener: (event: TabChangeEvent) => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  /**
   * Zotero 10 unloads less-recently-used reader tabs ("reader-unloaded") and
   * their tab-content has no iframe until the tab is selected. A hover preview
   * can call Zotero_Tabs' own load hook for the existing tab id: this creates
   * the reader/note in the background without changing the selected tab.
   * The tab stays loaded afterwards: unloading it would rebuild the native tab
   * DOM under the pointer and make the hover preview flicker in a loop. Zotero's
   * own least-recently-used unload pass manages memory from there.
   */
  async prepareTabPreview(windowId: WindowId, tabId: TabId): Promise<boolean> {
    const win = this.windowsById.get(windowId) as any;
    const api = win?.Zotero_Tabs;
    if (!win || !api) {
      return false;
    }
    const tabs: any[] = Array.isArray(api._tabs) ? api._tabs : [];
    const tab = tabs.find((item) => item?.id === tabId);
    if (!tab) {
      return false;
    }
    const rawType = String(tab.type ?? "");
    if (!rawType.endsWith("-unloaded")) {
      return true;
    }
    if (typeof api._getHook !== "function" || typeof api.markAsLoaded !== "function") {
      return false;
    }
    const key = `${windowId}\u0000${tabId}`;
    if (this.previewLoading.has(key)) {
      return false;
    }
    const baseType = rawType.slice(0, -"-unloaded".length);
    const tabIndex = tabs.indexOf(tab);
    const previousType = rawType;
    this.previewLoading.add(key);
    try {
      tab.type = `${baseType}-loading`;
      const hook = api._getHook(baseType, "load");
      await hook(tab, tabIndex, {});
      api.markAsLoaded(tabId);
      return true;
    } catch {
      try {
        tab.type = previousType;
      } catch {
        // Ignore.
      }
      return false;
    } finally {
      this.previewLoading.delete(key);
    }
  }

  hideTabs(windowId: WindowId, hiddenTabIds: TabId[], placeholderTabIds: TabId[] = []): boolean {
    const win = this.windowsById.get(windowId);
    const doc = win?.document;
    if (!win || !doc) {
      return false;
    }
    this.clearHiddenTabs(windowId);
    const uniqueHidden = [...new Set(hiddenTabIds)].filter(Boolean);
    const placeholders = [...new Set(placeholderTabIds)].filter(
      (id) => typeof id === "string" && id.trim().length > 0,
    );
    if (!uniqueHidden.length && !placeholders.length) {
      return true;
    }
    const findNode = (id: string): Element | null =>
      doc.querySelector(`.tabs-wrapper .tab[data-id="${cssAttr(id)}"]`);
    const hiddenNodes = uniqueHidden.map(findNode).filter(Boolean);
    const placeholderNodes = placeholders.map(findNode).filter(Boolean);
    if (!hiddenNodes.length && !placeholderNodes.length) {
      this.capabilities.hideTabs = false;
      return false;
    }

    const rules: string[] = [];
    for (const id of uniqueHidden) {
      rules.push(`.tabs-wrapper .tab[data-id="${cssAttr(id)}"] { display: none !important; }`);
    }
    for (const id of placeholders) {
      const selector = `.tabs-wrapper .tab[data-id="${cssAttr(id)}"]`;
      rules.push(
        `${selector} { flex: 0 0 132px !important; width: 132px !important; min-width: 132px !important; max-width: 132px !important; visibility: hidden !important; pointer-events: none !important; overflow: hidden !important; }`,
      );
    }
    const style = doc.createElement("style");
    style.id = `grouptab-visibility-${windowId}`;
    style.textContent = rules.join("\n");
    (doc.head ?? doc.documentElement).appendChild(style);
    this.visibilityStyles.set(windowId, style);
    this.capabilities.hideTabs = true;
    return true;
  }

  clearHiddenTabs(windowId: WindowId): void {
    const style = this.visibilityStyles.get(windowId);
    if (style) {
      try {
        style.remove();
      } catch {
        // Window may be gone.
      }
      this.visibilityStyles.delete(windowId);
    }
    const win = this.windowsById.get(windowId);
    try {
      win?.document?.getElementById(`grouptab-visibility-${windowId}`)?.remove();
    } catch {
      // Ignore.
    }
  }

  refreshCapabilities(): void {
    this.capabilities.menuManager = Boolean((Zotero as any)?.MenuManager?.registerMenu);
    for (const ref of this.listWindows()) {
      this.detectHideSupport(ref.window);
    }
  }

  destroy(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const windowId of [...this.visibilityStyles.keys()]) {
      this.clearHiddenTabs(windowId);
    }
    if (this.observerId) {
      try {
        Zotero.Notifier.unregisterObserver(this.observerId);
      } catch {
        // Ignore.
      }
      this.observerId = undefined;
    }
    this.listeners.clear();
    this.windowsById.clear();
  }

  private detectHideSupport(win: Window): void {
    try {
      const found = Boolean(win.document?.querySelector(".tabs-wrapper .tab[data-id]"));
      if (found) {
        this.capabilities.hideTabs = true;
      }
    } catch {
      // Ignore.
    }
  }

  private requireApi(windowId: WindowId): any {
    const api = (this.windowsById.get(windowId) as any)?.Zotero_Tabs;
    if (!api) {
      throw new Error(`Zotero_Tabs is unavailable for window ${windowId}`);
    }
    return api;
  }

  private registerNotifier(): void {
    try {
      if (!Zotero.Notifier?.registerObserver) {
        return;
      }
      this.observerId = Zotero.Notifier.registerObserver(
        {
          notify: (event: string) => {
            this.emitChanged({ kind: "notifier", detail: event });
          },
        },
        ["tab"],
        "grouptab",
      );
    } catch {
      this.observerId = undefined;
    }
  }

  private emitChanged(event: TabChangeEvent): void {
    if (this.disposed) {
      return;
    }
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // Listener isolation is also enforced by the feature layer.
      }
    }
  }
}

function normalizeHint(value: unknown): TabHint | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const hint = value as Record<string, unknown>;
  if (typeof hint.groupId !== "string" || !hint.groupId) {
    return null;
  }
  return {
    groupId: hint.groupId,
    order: typeof hint.order === "number" && Number.isFinite(hint.order) ? hint.order : 0,
    v: 1,
  };
}
