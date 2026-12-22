import type { TabId, WindowId } from "./domain/types";

export interface SelectionChange {
  windowId: WindowId;
  tabIds: TabId[];
}

/**
 * Per-window multi-selection of native tabs (Ctrl/Cmd+click toggles,
 * Shift+click selects a range). Owned by the kernel so any feature (native
 * tab menu, sidebar actions, future batch tools) can read or change it
 * without knowing how the selection was made.
 */
export interface SelectionService {
  get(windowId: WindowId): TabId[];
  isSelected(windowId: WindowId, tabId: TabId): boolean;
  set(windowId: WindowId, tabIds: TabId[]): void;
  toggle(windowId: WindowId, tabId: TabId): void;
  clear(windowId: WindowId): void;
  clearAll(): void;
  /** Drops ids that are no longer live in the window (called after tab changes). */
  prune(windowId: WindowId, liveTabIds: Iterable<TabId>): void;
  subscribe(listener: (change: SelectionChange) => void): { dispose(): void };
}

export class SelectionStore implements SelectionService {
  private readonly selections = new Map<WindowId, Set<TabId>>();
  private readonly listeners = new Set<(change: SelectionChange) => void>();

  get(windowId: WindowId): TabId[] {
    return [...(this.selections.get(windowId) ?? [])];
  }

  isSelected(windowId: WindowId, tabId: TabId): boolean {
    return this.selections.get(windowId)?.has(tabId) ?? false;
  }

  set(windowId: WindowId, tabIds: TabId[]): void {
    const next = new Set(tabIds.filter((id) => typeof id === "string" && id.length > 0));
    if (!next.size) {
      this.clear(windowId);
      return;
    }
    const previous = this.selections.get(windowId);
    if (previous && sameSet(previous, next)) {
      return;
    }
    this.selections.set(windowId, next);
    this.emit(windowId);
  }

  toggle(windowId: WindowId, tabId: TabId): void {
    const current = new Set(this.selections.get(windowId) ?? []);
    if (current.has(tabId)) {
      current.delete(tabId);
    } else {
      current.add(tabId);
    }
    if (!current.size) {
      this.selections.delete(windowId);
      this.emit(windowId);
      return;
    }
    this.selections.set(windowId, current);
    this.emit(windowId);
  }

  clear(windowId: WindowId): void {
    if (!this.selections.has(windowId)) {
      return;
    }
    this.selections.delete(windowId);
    this.emit(windowId);
  }

  clearAll(): void {
    for (const windowId of [...this.selections.keys()]) {
      this.clear(windowId);
    }
  }

  prune(windowId: WindowId, liveTabIds: Iterable<TabId>): void {
    const current = this.selections.get(windowId);
    if (!current) {
      return;
    }
    const live = new Set(liveTabIds);
    let changed = false;
    for (const tabId of [...current]) {
      if (!live.has(tabId)) {
        current.delete(tabId);
        changed = true;
      }
    }
    if (!current.size) {
      this.selections.delete(windowId);
      this.emit(windowId);
      return;
    }
    if (changed) {
      this.emit(windowId);
    }
  }

  subscribe(listener: (change: SelectionChange) => void): { dispose(): void } {
    this.listeners.add(listener);
    return {
      dispose: () => {
        this.listeners.delete(listener);
      },
    };
  }

  private emit(windowId: WindowId): void {
    const change: SelectionChange = { windowId, tabIds: this.get(windowId) };
    for (const listener of [...this.listeners]) {
      try {
        listener(change);
      } catch {
        // Selection listeners are isolated.
      }
    }
  }
}

function sameSet(a: Set<TabId>, b: Set<TabId>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const value of a) {
    if (!b.has(value)) {
      return false;
    }
  }
  return true;
}
