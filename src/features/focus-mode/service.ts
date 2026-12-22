import type { GroupId, WindowId } from "../../core/domain/types";
import type { TabPort } from "../../core/ports";
import type { Disposable } from "../../kernel/contracts";
import type { ScopedLogger } from "../../kernel/logger";
import type { GroupsService } from "../groups-core/types";

export interface FocusModeServiceOptions {
  groups: GroupsService;
  tabPort: TabPort;
  logger: ScopedLogger;
  events?: { emit(event: string, payload: Record<string, unknown>): Promise<unknown> };
}

function cssAttr(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * Focus mode: per window, shows only the focused group's tabs in the native
 * tab bar (plus pinned tabs) and hides other groups' overlay chips/bands.
 * Uses its own per-window style element so it composes with group-collapse's
 * visibility styles. In-memory state; cleared on window unload / dispose.
 */
export class FocusModeService {
  private readonly groups: GroupsService;
  private readonly tabPort: TabPort;
  private readonly logger: ScopedLogger;
  private readonly events?: FocusModeServiceOptions["events"];
  private readonly focused = new Map<WindowId, GroupId>();
  private readonly styles = new Map<WindowId, HTMLElement>();
  private readonly listeners = new Set<() => void>();
  private readonly subscriptions: Disposable[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(options: FocusModeServiceOptions) {
    this.groups = options.groups;
    this.tabPort = options.tabPort;
    this.logger = options.logger;
    this.events = options.events;
    this.subscriptions.push(this.groups.subscribe(() => this.scheduleApply()));
    this.subscriptions.push(this.tabPort.onTabsChanged(() => this.scheduleApply()));
  }

  subscribe(listener: () => void): Disposable {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  focusedGroup(windowId: WindowId): GroupId | undefined {
    return this.focused.get(windowId);
  }

  isFocused(windowId: WindowId, groupId?: GroupId): boolean {
    const active = this.focused.get(windowId);
    return groupId ? active === groupId : Boolean(active);
  }

  async enter(windowId: WindowId, groupId: GroupId): Promise<void> {
    const group = this.groups.getGroup(groupId);
    const view = this.groups.getGroupView(windowId, groupId);
    if (!group || !view) {
      throw new Error("Unknown group");
    }
    const first = view.members[0];
    if (!first) {
      throw new Error("Group has no tabs");
    }
    this.focused.set(windowId, groupId);
    this.applyWindow(windowId);
    try {
      await this.tabPort.select(windowId, first.tabId);
    } catch (error) {
      this.logger.warn("focus.select_failed", String(error), { windowId, groupId });
    }
    this.logger.info("focus.entered", "Focus mode entered", {
      windowId,
      groupId,
      groupName: group.name,
    });
    this.emit("focus:changed", { windowId, groupId });
    this.notify();
  }

  exit(windowId: WindowId, reason = "user"): boolean {
    const groupId = this.focused.get(windowId);
    if (!groupId) {
      return false;
    }
    this.focused.delete(windowId);
    this.clearStyle(windowId);
    this.logger.info("focus.exited", "Focus mode exited", { windowId, groupId, reason });
    this.emit("focus:changed", { windowId, groupId: null });
    this.notify();
    return true;
  }

  async toggle(windowId: WindowId, groupId?: GroupId): Promise<boolean> {
    const active = this.focused.get(windowId);
    if (active && (!groupId || active === groupId)) {
      this.exit(windowId);
      return false;
    }
    let target = groupId;
    if (!target) {
      const snapshot = this.groups.getWindowSnapshot(windowId);
      const binding = snapshot.selectedTabId
        ? snapshot.bindings.find(
            (item) => item.tabId === snapshot.selectedTabId && !item.orphaned,
          )
        : undefined;
      target =
        binding?.groupId ??
        snapshot.groups.find((view) => view.members.length > 0)?.group.id;
    }
    if (!target) {
      throw new Error("Group has no tabs");
    }
    await this.enter(windowId, target);
    return true;
  }

  detachWindow(windowId: WindowId): void {
    this.focused.delete(windowId);
    this.clearStyle(windowId);
  }

  refresh(): void {
    for (const windowId of [...this.focused.keys()]) {
      this.applyWindow(windowId);
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    for (const windowId of [...this.focused.keys()]) {
      this.clearStyle(windowId);
    }
    this.focused.clear();
    this.listeners.clear();
  }

  // ---------------------------------------------------------------- internal

  private scheduleApply(): void {
    if (this.disposed || !this.focused.size) {
      return;
    }
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.refresh();
    }, 80);
  }

  private applyWindow(windowId: WindowId): void {
    if (this.disposed) {
      return;
    }
    const groupId = this.focused.get(windowId);
    if (!groupId) {
      this.clearStyle(windowId);
      return;
    }
    const view = this.groups.getGroupView(windowId, groupId);
    if (!view || !view.members.length) {
      this.exit(windowId, "empty");
      return;
    }
    const win = this.tabPort.getWindow(windowId);
    const doc = win?.document;
    if (!win || !doc) {
      return;
    }
    const snapshot = this.groups.getWindowSnapshot(windowId);
    const memberIds = new Set(view.members.map((member) => member.tabId));
    const hiddenIds = snapshot.liveTabs
      .filter((tab) => !tab.pinned && !memberIds.has(tab.tabId))
      .map((tab) => tab.tabId);
    const rules: string[] = [];
    for (const id of hiddenIds) {
      rules.push(`.tabs-wrapper .tab[data-id="${cssAttr(id)}"] { display: none !important; }`);
    }
    rules.push(
      `#grouptab-root .gt-chip:not([data-group-id="${cssAttr(groupId)}"]), #grouptab-root .gt-band:not([data-group-id="${cssAttr(groupId)}"]) { display: none !important; }`,
    );
    const styleId = `grouptab-focus-${windowId}`;
    let style = this.styles.get(windowId);
    if (!style || !style.isConnected) {
      style = doc.createElement("style");
      style.id = styleId;
      style.setAttribute("data-gt-owner", "grouptab");
      (doc.head ?? doc.documentElement).appendChild(style);
      this.styles.set(windowId, style);
    }
    style.textContent = rules.join("\n");
    // Keep selection inside the focused group.
    const selected = snapshot.selectedTabId;
    if (selected && !memberIds.has(selected)) {
      const selectedTab = snapshot.liveTabs.find((tab) => tab.tabId === selected);
      if (selectedTab && !selectedTab.pinned) {
        const first = view.members[0];
        if (first) {
          void this.tabPort.select(windowId, first.tabId).catch(() => undefined);
        }
      }
    }
  }

  private clearStyle(windowId: WindowId): void {
    const style = this.styles.get(windowId);
    if (style) {
      try {
        style.remove();
      } catch {
        // Ignore.
      }
      this.styles.delete(windowId);
    }
    try {
      this.tabPort
        .getWindow(windowId)
        ?.document?.getElementById(`grouptab-focus-${windowId}`)
        ?.remove();
    } catch {
      // Ignore.
    }
  }

  private emit(event: string, payload: Record<string, unknown>): void {
    try {
      void this.events?.emit(event, payload);
    } catch {
      // Ignore.
    }
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        this.logger.warn("focus.listener_failed", String(error));
      }
    }
  }
}
