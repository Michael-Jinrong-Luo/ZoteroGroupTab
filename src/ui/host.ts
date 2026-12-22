import type { CommandResult, CommandRunContext, L10n } from "../kernel/contracts";
import type { ScopedLogger } from "../kernel/logger";
import type { Registry } from "../kernel/registry";
import type { ServiceContainer } from "../kernel/services";
import type { StateStore } from "../kernel/state-store";
import type { CollapseService } from "../features/group-collapse/service";
import type { GroupsService } from "../features/groups-core/types";
import type { TabPort } from "../core/ports";
import type { SelectionService } from "../core/selection";
import type { WindowSnapshot } from "../core/domain/types";
import { ContextMenuController } from "./context-menu/context-menu";
import { HubDialog } from "./hub/hub-dialog";
import { GroupPanel } from "./panel/group-panel";
import { TabPreviewController } from "./preview/tab-preview";
import { UI_CSS } from "./styles/styles";
import { GroupLayer } from "./tabbar/group-layer";
import { TabSelectionController } from "./tabbar/tab-selection";

export interface WindowHostDeps {
  win: Window;
  windowId: string;
  l10n: L10n;
  registry: Registry;
  logger: ScopedLogger;
  services: ServiceContainer;
  stateStore: StateStore;
  groups: GroupsService;
  iconUrl: string;
  execute(commandId: string, args?: Record<string, unknown>): Promise<CommandResult>;
  buildCommandContext(): CommandRunContext;
  getCollapse(): CollapseService | undefined;
  selection?: SelectionService;
}

/**
 * Per-window UI host. Owns every DOM node and listener Group Tab adds to a
 * Zotero main window (style, overlay layer, sidebar, launcher, toast, context
 * menu, hub dialog, preview card, selection listeners) and removes all of them
 * on dispose. The host never mutates state directly; every action goes through
 * the command bus.
 */
export class WindowUiHost {
  private readonly deps: WindowHostDeps;
  private readonly doc: Document;
  private readonly style: HTMLStyleElement;
  private readonly menu: ContextMenuController;
  private readonly layer: GroupLayer;
  private readonly panel: GroupPanel;
  private readonly hub: HubDialog;
  private readonly preview: TabPreviewController;
  private readonly selection?: SelectionService;
  private readonly selectionCtrl?: TabSelectionController;
  private readonly unsubs: Array<() => void> = [];
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly observers: Array<{ disconnect(): void }> = [];
  private readonly onResize: () => void;
  private readonly onScroll: () => void;
  private frame: number | ReturnType<typeof setTimeout> | undefined;
  private frameTimer: ReturnType<typeof setTimeout> | undefined;
  private frameIsRaf = false;
  private layerFrame: number | ReturnType<typeof setTimeout> | undefined;
  private layerTimer: ReturnType<typeof setTimeout> | undefined;
  private layerFrameIsRaf = false;
  private lastSnapshot: WindowSnapshot | null = null;
  private mounted = false;
  private disposed = false;
  private observeAttempts = 0;

  constructor(deps: WindowHostDeps) {
    this.deps = deps;
    this.doc = deps.win.document;
    this.selection = deps.selection ?? deps.services.tryGet<SelectionService>("selection");

    this.style = this.doc.createElement("style");
    this.style.id = "grouptab-ui-style";
    this.style.setAttribute("data-gt-owner", "grouptab");
    this.style.textContent = UI_CSS;
    (this.doc.head ?? this.doc.documentElement).appendChild(this.style);

    const openMenu = (x: number, y: number, context: Record<string, unknown>): void => {
      const surface = context.groupId ? "group" : "tab";
      this.menu.open(surface, context, x, y);
    };

    this.menu = new ContextMenuController({
      doc: this.doc,
      registry: deps.registry,
      l10n: deps.l10n,
      logger: deps.logger,
      execute: (commandId, args) => this.execute(commandId, args),
      buildCommandContext: () => deps.buildCommandContext(),
    });

    this.layer = new GroupLayer({
      win: deps.win,
      windowId: deps.windowId,
      l10n: deps.l10n,
      registry: deps.registry,
      logger: deps.logger,
      execute: (commandId, args) => this.execute(commandId, args),
      openMenu,
      openActions: (items, x, y) => this.menu.openActions(items, x, y),
      getCollapse: () => deps.getCollapse(),
      getGroupCollapsed: (groupId) => deps.groups.getGroup(groupId)?.collapsed,
    });

    this.hub = new HubDialog({
      win: deps.win,
      windowId: deps.windowId,
      l10n: deps.l10n,
      registry: deps.registry,
      logger: deps.logger,
      services: deps.services,
      getSnapshot: () =>
        this.lastSnapshot ?? deps.groups.getWindowSnapshot(deps.windowId),
      execute: (commandId, args) => this.execute(commandId, args),
    });

    this.panel = new GroupPanel({
      win: deps.win,
      windowId: deps.windowId,
      l10n: deps.l10n,
      registry: deps.registry,
      logger: deps.logger,
      services: deps.services,
      stateStore: deps.stateStore,
      groups: deps.groups,
      ...(this.selection ? { selection: this.selection } : {}),
      iconUrl: deps.iconUrl,
      execute: (commandId, args) => this.execute(commandId, args),
      openMenu,
    });

    this.preview = new TabPreviewController({
      win: deps.win,
      windowId: deps.windowId,
      l10n: deps.l10n,
      services: deps.services,
      stateStore: deps.stateStore,
      logger: deps.logger,
      getSnapshot: () =>
        this.lastSnapshot ?? deps.groups.getWindowSnapshot(deps.windowId),
    });

    const tabPort = deps.services.tryGet<TabPort>("tabPort");
    if (this.selection && tabPort) {
      this.selectionCtrl = new TabSelectionController({
        win: deps.win,
        doc: this.doc,
        windowId: deps.windowId,
        selection: this.selection,
        tabPort,
        logger: deps.logger,
      });
    }

    const groupsSub = deps.groups.subscribe(() => this.scheduleRefresh());
    this.unsubs.push(() => groupsSub.dispose());
    const stateSub = deps.stateStore.subscribe(() => this.scheduleRefresh());
    this.unsubs.push(() => stateSub.dispose());
    if (this.selection) {
      const selSub = this.selection.subscribe((change) => {
        if (change.windowId === deps.windowId) {
          // Selection is UI-only and must feel instant; update in place now.
          this.refreshNow();
        }
      });
      this.unsubs.push(() => selSub.dispose());
    }

    this.onResize = () => this.scheduleRefresh();
    this.onScroll = () => this.scheduleLayerRefresh();
    deps.win.addEventListener("resize", this.onResize);
    this.observeTabBar();
    this.scheduleRefresh();
  }

  private execute(commandId: string, args?: unknown): Promise<CommandResult> {
    const payload =
      args && typeof args === "object" && !Array.isArray(args)
        ? (args as Record<string, unknown>)
        : undefined;
    return this.deps.execute(commandId, payload);
  }

  /**
   * Debounced refresh via rAF. A timer races the rAF so occluded or background
   * windows (where rAF may be throttled) still refresh promptly.
   */
  scheduleRefresh(): void {
    if (this.disposed || this.frame !== undefined) {
      return;
    }
    const win = this.deps.win as any;
    const run = (): void => {
      if (this.frame === undefined) {
        return;
      }
      if (this.frameIsRaf) {
        try {
          win.cancelAnimationFrame?.(this.frame);
        } catch {
          // Ignore.
        }
      }
      if (this.frameTimer !== undefined) {
        clearTimeout(this.frameTimer);
        this.frameTimer = undefined;
      }
      this.frame = undefined;
      this.refreshNow();
    };
    if (typeof win.requestAnimationFrame === "function") {
      this.frameIsRaf = true;
      this.frame = win.requestAnimationFrame(run);
      this.frameTimer = setTimeout(run, 120);
    } else {
      this.frameIsRaf = false;
      this.frame = setTimeout(run, 16);
    }
  }

  /** Lightweight refresh for tab-bar geometry only (scroll, resize, DOM mutations). */
  private scheduleLayerRefresh(): void {
    if (this.disposed || this.layerFrame !== undefined) {
      return;
    }
    const win = this.deps.win as any;
    const run = (): void => {
      if (this.layerFrame === undefined) {
        return;
      }
      if (this.layerFrameIsRaf) {
        try {
          win.cancelAnimationFrame?.(this.layerFrame);
        } catch {
          // Ignore.
        }
      }
      if (this.layerTimer !== undefined) {
        clearTimeout(this.layerTimer);
        this.layerTimer = undefined;
      }
      this.layerFrame = undefined;
      this.layerRefreshNow();
    };
    if (typeof win.requestAnimationFrame === "function") {
      this.layerFrameIsRaf = true;
      this.layerFrame = win.requestAnimationFrame(run);
      this.layerTimer = setTimeout(run, 120);
    } else {
      this.layerFrameIsRaf = false;
      this.layerFrame = setTimeout(run, 16);
    }
  }

  private layerRefreshNow(): void {
    if (this.disposed) {
      return;
    }
    try {
      const snapshot = this.lastSnapshot ?? this.deps.groups.getWindowSnapshot(this.deps.windowId);
      this.layer.update(snapshot);
      if (!this.deps.stateStore.peek().core.ui.previewEnabled) {
        this.preview.hide();
      }
    } catch (error) {
      this.deps.logger.error("window.layer_refresh_failed", String(error));
    }
  }

  refreshNow(): void {
    if (this.disposed) {
      return;
    }
    try {
      const snapshot = this.deps.groups.getWindowSnapshot(this.deps.windowId);
      this.lastSnapshot = snapshot;
      this.selectionCtrl?.sync();
      this.layer.update(snapshot);
      this.panel.update(snapshot);
      if (!this.deps.stateStore.peek().core.ui.previewEnabled) {
        this.preview.hide();
      }
      this.mounted = true;
    } catch (error) {
      this.deps.logger.error("window.refresh_failed", String(error));
    }
  }

  /** Full re-render after a feature was enabled/disabled or slots changed. */
  forceRefresh(): void {
    if (this.disposed) {
      return;
    }
    try {
      this.layer.refresh();
      this.panel.refreshSlots();
      if (this.hub.isOpen()) {
        this.hub.refresh();
      }
    } catch (error) {
      this.deps.logger.error("window.force_refresh_failed", String(error));
    }
    this.scheduleRefresh();
  }

  openHub(tabId?: string): void {
    if (this.disposed) {
      return;
    }
    try {
      this.hub.open(tabId);
    } catch (error) {
      this.deps.logger.error("window.open_hub_failed", String(error));
    }
  }

  showToast(message: string, level: "info" | "warn" | "error" = "info"): void {
    if (this.disposed) {
      return;
    }
    this.panel.showToast(message, level);
  }

  isMounted(): boolean {
    return this.mounted;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const [timer, isRaf] of [
      [this.frameTimer, false],
      [this.layerTimer, false],
    ] as Array<[ReturnType<typeof setTimeout> | undefined, boolean]>) {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
    this.frameTimer = undefined;
    this.layerTimer = undefined;
    if (this.frame !== undefined) {
      if (this.frameIsRaf) {
        try {
          (this.deps.win as any).cancelAnimationFrame?.(this.frame);
        } catch {
          // Ignore.
        }
      } else {
        clearTimeout(this.frame as ReturnType<typeof setTimeout>);
      }
      this.frame = undefined;
    }
    if (this.layerFrame !== undefined) {
      if (this.layerFrameIsRaf) {
        try {
          (this.deps.win as any).cancelAnimationFrame?.(this.layerFrame);
        } catch {
          // Ignore.
        }
      } else {
        clearTimeout(this.layerFrame as ReturnType<typeof setTimeout>);
      }
      this.layerFrame = undefined;
    }
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
    try {
      this.deps.win.removeEventListener("resize", this.onResize);
    } catch {
      // Ignore.
    }
    const container = this.doc.getElementById("tab-bar-container");
    try {
      container?.removeEventListener("scroll", this.onScroll, true);
    } catch {
      // Ignore.
    }
    for (const observer of this.observers.splice(0)) {
      try {
        observer.disconnect();
      } catch {
        // Ignore.
      }
    }
    for (const unsubscribe of this.unsubs.splice(0)) {
      try {
        unsubscribe();
      } catch {
        // Ignore.
      }
    }
    try {
      this.preview.dispose();
    } catch {
      // Ignore.
    }
    try {
      this.selectionCtrl?.dispose();
    } catch {
      // Ignore.
    }
    try {
      this.hub.dispose();
    } catch {
      // Ignore.
    }
    try {
      this.menu.dispose();
    } catch {
      // Ignore.
    }
    try {
      this.layer.dispose();
    } catch {
      // Ignore.
    }
    try {
      this.panel.dispose();
    } catch {
      // Ignore.
    }
    try {
      this.style.remove();
    } catch {
      // Ignore.
    }
    // Safety sweep: remove any leftover Group Tab node in this window.
    try {
      for (const node of Array.from(this.doc.querySelectorAll('[data-gt-owner="grouptab"]'))) {
        node.remove();
      }
      for (const id of [
        "grouptab-root",
        "grouptab-panel",
        "grouptab-launcher",
        "grouptab-toast",
        "grouptab-context-menu",
        "grouptab-ui-style",
        "grouptab-overlay-layout",
        "grouptab-hub",
        "grouptab-tab-preview",
      ]) {
        this.doc.getElementById(id)?.remove();
      }
      this.doc.documentElement.removeAttribute("data-gt-dock");
    } catch {
      // Window may already be torn down.
    }
  }

  // ---------------------------------------------------------------- internal

  private observeTabBar(): void {
    if (this.disposed) {
      return;
    }
    const container = this.doc.getElementById("tab-bar-container");
    if (!container) {
      if (this.observeAttempts < 40) {
        this.observeAttempts += 1;
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          this.observeTabBar();
        }, 250);
        this.timers.add(timer);
      }
      return;
    }
    const win = this.deps.win as any;
    const MO = win.MutationObserver ?? (globalThis as any).MutationObserver;
    if (typeof MO === "function") {
      try {
        const observer = new MO(() => this.scheduleLayerRefresh());
        observer.observe(container, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["data-id", "class", "style", "title"],
          characterData: true,
        });
        this.observers.push(observer);
      } catch (error) {
        this.deps.logger.warn("window.observer_failed", String(error));
      }
    }
    const RO = win.ResizeObserver ?? (globalThis as any).ResizeObserver;
    if (typeof RO === "function") {
      try {
        const observer = new RO(() => this.scheduleLayerRefresh());
        observer.observe(container);
        // Collapsed group pills live next to Help; relayout that row too when
        // the menu bar changes width/visibility (locale, full screen, resize).
        const menubar = this.doc.getElementById("toolbar-menubar");
        if (menubar) {
          observer.observe(menubar);
        }
        this.observers.push(observer);
      } catch {
        // ResizeObserver is optional.
      }
    }
    container.addEventListener("scroll", this.onScroll, { passive: true, capture: true });
  }
}
