import type { ScopedLogger } from "../../kernel/logger";
import type { TabPort } from "../../core/ports";
import type { SelectionService } from "../../core/selection";
import type { TabId } from "../../core/domain/types";

export interface TabSelectionDeps {
  win: Window;
  doc: Document;
  windowId: string;
  selection: SelectionService;
  tabPort: TabPort;
  logger: ScopedLogger;
}

/**
 * Native tab-bar multi-selection: Ctrl/Cmd+click toggles a tab, Shift+click
 * selects a contiguous range in DOM order. Plain clicks clear the selection
 * and fall through to Zotero's own tab activation. Selected tabs receive the
 * `gt-tab-multiselected` class; features read the selection from the kernel
 * `selection` service.
 */
export class TabSelectionController {
  private readonly deps: TabSelectionDeps;
  private anchor: string | null = null;
  private readonly offs: Array<() => void> = [];
  private readonly unsub: () => void;

  constructor(deps: TabSelectionDeps) {
    this.deps = deps;
    this.attach();
    this.unsub = deps.selection
      .subscribe((change) => {
        if (change.windowId === deps.windowId) {
          this.updateHighlight();
        }
      })
      .dispose;
    this.updateHighlight();
  }

  /** Drops selection entries for tabs that no longer exist and refreshes highlights. */
  sync(): void {
    const live = this.deps.tabPort.listTabs(this.deps.windowId);
    const liveIds = new Set(live.map((tab) => tab.tabId));
    this.deps.selection.prune(this.deps.windowId, liveIds);
    if (this.anchor && !liveIds.has(this.anchor)) {
      this.anchor = null;
    }
    this.updateHighlight();
  }

  updateHighlight(): void {
    const { doc, windowId, selection } = this.deps;
    const selected = new Set(selection.get(windowId));
    for (const node of Array.from(doc.querySelectorAll(".tabs-wrapper .tab[data-id]"))) {
      const id = node.getAttribute("data-id");
      const active = Boolean(id && selected.has(id));
      node.classList.toggle("gt-tab-multiselected", active);
      if (active) {
        node.setAttribute("data-gt-multiselected", "true");
      } else {
        node.removeAttribute("data-gt-multiselected");
      }
    }
  }

  dispose(): void {
    for (const off of this.offs.splice(0)) {
      try {
        off();
      } catch {
        // Ignore.
      }
    }
    try {
      this.unsub();
    } catch {
      // Ignore.
    }
    for (const node of Array.from(
      this.deps.doc.querySelectorAll(".tabs-wrapper .tab.gt-tab-multiselected"),
    )) {
      node.classList.remove("gt-tab-multiselected");
      node.removeAttribute("data-gt-multiselected");
    }
  }

  // ---------------------------------------------------------------- internal

  private attach(): void {
    const doc = this.deps.doc;
    const onDown = (event: Event) => this.onMouseDown(event as MouseEvent);
    const onClick = (event: Event) => this.onClick(event as MouseEvent);
    const onContext = (event: Event) => this.onContextMenu(event as MouseEvent);
    const onKey = (event: Event) => this.onKeyDown(event as KeyboardEvent);
    doc.addEventListener("mousedown", onDown, true);
    doc.addEventListener("click", onClick, true);
    doc.addEventListener("contextmenu", onContext, true);
    doc.addEventListener("keydown", onKey, true);
    this.offs.push(
      () => doc.removeEventListener("mousedown", onDown, true),
      () => doc.removeEventListener("click", onClick, true),
      () => doc.removeEventListener("contextmenu", onContext, true),
      () => doc.removeEventListener("keydown", onKey, true),
    );
  }

  private closestTab(target: EventTarget | null): HTMLElement | null {
    const element = target as Element | null;
    if (!element || typeof element.closest !== "function") {
      return null;
    }
    return element.closest(".tabs-wrapper .tab[data-id]") as HTMLElement | null;
  }

  private isPinned(tabId: string): boolean {
    const tab = this.deps.tabPort
      .listTabs(this.deps.windowId)
      .find((item) => item.tabId === tabId);
    return Boolean(tab?.pinned);
  }

  private orderedTabIds(): string[] {
    const live = new Map(
      this.deps.tabPort.listTabs(this.deps.windowId).map((tab) => [tab.tabId, tab]),
    );
    const ids: string[] = [];
    for (const node of Array.from(
      this.deps.doc.querySelectorAll(".tabs-wrapper .tab[data-id]"),
    )) {
      const id = node.getAttribute("data-id");
      if (!id) {
        continue;
      }
      const tab = live.get(id);
      if (tab && !tab.pinned) {
        ids.push(id);
      }
    }
    return ids;
  }

  private onMouseDown(event: MouseEvent): void {
    if (event.button !== 0) {
      return;
    }
    const anchorEl = this.closestTab(event.target);
    if (!anchorEl) {
      return;
    }
    const target = event.target as Element | null;
    if (target?.closest?.(".tab-close-button, button, .gt-chip, input, textarea, select")) {
      return;
    }
    const tabId = anchorEl.getAttribute("data-id");
    if (!tabId || this.isPinned(tabId)) {
      return;
    }
    const { selection, windowId } = this.deps;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      this.anchor = tabId;
      selection.toggle(windowId, tabId);
      return;
    }
    if (event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      const anchor = this.anchor ?? this.deps.tabPort.getSelectedTabId(windowId);
      this.selectRange(anchor, tabId);
      return;
    }
    this.anchor = tabId;
    if (selection.get(windowId).length) {
      selection.clear(windowId);
    }
  }

  private onClick(event: MouseEvent): void {
    if (!(event.ctrlKey || event.metaKey || event.shiftKey)) {
      return;
    }
    const anchorEl = this.closestTab(event.target);
    if (!anchorEl) {
      return;
    }
    // Swallow the follow-up click so Zotero does not activate the tab while
    // building a multi-selection.
    event.preventDefault();
    event.stopPropagation();
  }

  private onContextMenu(event: MouseEvent): void {
    const anchorEl = this.closestTab(event.target);
    if (!anchorEl) {
      return;
    }
    const tabId = anchorEl.getAttribute("data-id");
    if (!tabId) {
      return;
    }
    this.anchor = tabId;
    const { selection, windowId } = this.deps;
    if (selection.get(windowId).length && !selection.isSelected(windowId, tabId)) {
      selection.clear(windowId);
    }
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.key !== "Escape") {
      return;
    }
    if (this.deps.selection.get(this.deps.windowId).length) {
      this.deps.selection.clear(this.deps.windowId);
      this.anchor = null;
    }
  }

  private selectRange(anchorId: TabId | null, targetId: TabId): void {
    const ordered = this.orderedTabIds();
    const targetIndex = ordered.indexOf(targetId);
    if (targetIndex < 0) {
      return;
    }
    const anchorIndex = anchorId ? ordered.indexOf(anchorId) : -1;
    if (anchorIndex < 0) {
      this.deps.selection.set(this.deps.windowId, [targetId]);
      return;
    }
    const start = Math.min(anchorIndex, targetIndex);
    const end = Math.max(anchorIndex, targetIndex);
    this.deps.selection.set(this.deps.windowId, ordered.slice(start, end + 1));
  }
}
