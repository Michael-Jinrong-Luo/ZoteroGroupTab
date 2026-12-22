import type { GroupId, TabId, WindowId } from "../../core/domain/types";
import type { TabPort } from "../../core/ports";
import type {
  Capabilities,
  Disposable,
  FeatureSettings,
  L10n,
  UiContext,
} from "../../kernel/contracts";
import type { ScopedLogger } from "../../kernel/logger";
import type { GroupsService } from "../groups-core/types";

export type CollapseMode = "auto" | "native" | "panel" | "off";
export type EffectiveCollapse = "native" | "panel" | "off";

export const COLLAPSE_MODES: readonly CollapseMode[] = ["auto", "native", "panel", "off"];

export function isCollapseMode(value: unknown): value is CollapseMode {
  return typeof value === "string" && (COLLAPSE_MODES as readonly string[]).includes(value);
}

export interface CollapseService {
  getMode(): CollapseMode;
  setMode(mode: CollapseMode): void;
  /** Mode actually in effect after capability fallback (auto -> panel). */
  effectiveMode(): EffectiveCollapse;
  nativeAvailable(): boolean;
  isDegraded(): boolean;
  isNativeCollapsed(groupId: GroupId): boolean;
  applyAll(): void;
  /** Re-applies native hiding after a UI remount or feature toggle. */
  refresh(): void;
  detachWindow(windowId: WindowId): void;
}

export interface CollapseServiceDeps {
  groups: GroupsService;
  tabPort: TabPort;
  settings: FeatureSettings;
  capabilities: Capabilities;
  logger: ScopedLogger;
  l10n: L10n;
  ui: Pick<UiContext, "toast" | "refresh">;
}

/**
 * Collapse controller. It owns the `collapsed` flag semantics of groups and
 * translates them into native tab hiding (via TabPort.hideTabs) or panel-only
 * collapse. Feature-off restores every hidden tab.
 */
export class CollapseController implements CollapseService {
  private readonly deps: CollapseServiceDeps;
  private readonly nativeCollapsed = new Map<WindowId, Set<GroupId>>();
  private readonly signatures = new Map<WindowId, string>();
  private readonly applied = new Set<WindowId>();
  private readonly disposables: Disposable[] = [];
  private degraded = false;
  private pending: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(deps: CollapseServiceDeps) {
    this.deps = deps;
    this.disposables.push(
      deps.settings.subscribe("mode", () => this.onModeChanged()),
    );
    this.disposables.push(
      deps.groups.subscribe(() => this.scheduleApply()),
    );
  }

  getMode(): CollapseMode {
    const raw = this.deps.settings.get("mode");
    return isCollapseMode(raw) ? raw : "auto";
  }

  setMode(mode: CollapseMode): void {
    if (!isCollapseMode(mode)) {
      throw new Error(`Invalid collapse mode: ${String(mode)}`);
    }
    this.degraded = false;
    if (this.getMode() === mode) {
      this.onModeChanged();
      return;
    }
    // FeatureSettingsImpl notifies synchronously from set().
    this.deps.settings.set("mode", mode);
  }

  effectiveMode(): EffectiveCollapse {
    const mode = this.getMode();
    if (mode === "off") {
      return "off";
    }
    if (mode === "panel") {
      return "panel";
    }
    return this.nativeAvailable() ? "native" : "panel";
  }

  nativeAvailable(): boolean {
    return Boolean(this.deps.capabilities.hideTabs);
  }

  isDegraded(): boolean {
    return this.degraded;
  }

  isNativeCollapsed(groupId: GroupId): boolean {
    for (const set of this.nativeCollapsed.values()) {
      if (set.has(groupId)) {
        return true;
      }
    }
    return false;
  }

  applyAll(): void {
    if (this.disposed) {
      return;
    }
    this.pruneWindows();
    for (const ref of this.deps.groups.listWindows()) {
      this.applyWindow(ref.windowId);
    }
  }

  refresh(): void {
    this.signatures.clear();
    this.applyAll();
  }

  detachWindow(windowId: WindowId): void {
    this.nativeCollapsed.delete(windowId);
    this.signatures.delete(windowId);
    this.applied.delete(windowId);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    if (this.pending !== undefined) {
      clearTimeout(this.pending);
      this.pending = undefined;
    }
    for (const item of this.disposables.splice(0)) {
      try {
        item.dispose();
      } catch {
        // Ignore.
      }
    }
    const windows = new Set<WindowId>([...this.applied, ...this.nativeCollapsed.keys()]);
    for (const windowId of windows) {
      try {
        this.deps.tabPort.clearHiddenTabs(windowId);
      } catch (error) {
        this.deps.logger.warn("collapse.restore_failed", String(error), { windowId });
      }
    }
    this.applied.clear();
    this.nativeCollapsed.clear();
    this.signatures.clear();
  }

  // ---------------------------------------------------------------- internal

  private scheduleApply(): void {
    if (this.disposed || this.pending !== undefined) {
      return;
    }
    this.pending = setTimeout(() => {
      this.pending = undefined;
      this.applyAll();
    }, 30);
  }

  private onModeChanged(): void {
    if (this.disposed) {
      return;
    }
    const mode = this.getMode();
    const effective = this.effectiveMode();
    this.deps.logger.info("collapse.mode_changed", "Collapse mode updated", {
      mode,
      effective,
      nativeAvailable: this.nativeAvailable(),
    });
    this.signatures.clear();
    this.applyAll();
    try {
      this.deps.ui.refresh();
    } catch {
      // Refresh is best-effort.
    }
  }

  private pruneWindows(): void {
    const live = new Set(this.deps.groups.listWindows().map((ref) => ref.windowId));
    for (const windowId of [...this.nativeCollapsed.keys()]) {
      if (!live.has(windowId)) {
        this.nativeCollapsed.delete(windowId);
        this.signatures.delete(windowId);
        this.applied.delete(windowId);
      }
    }
  }

  private applyWindow(windowId: WindowId): void {
    if (this.disposed) {
      return;
    }
    const effective = this.effectiveMode();
    if (effective !== "native") {
      if (this.applied.has(windowId) || this.nativeCollapsed.has(windowId)) {
        try {
          this.deps.tabPort.clearHiddenTabs(windowId);
        } catch (error) {
          this.deps.logger.warn("collapse.clear_failed", String(error), { windowId });
        }
        this.applied.delete(windowId);
        this.nativeCollapsed.delete(windowId);
        this.signatures.delete(windowId);
      }
      return;
    }

    let snapshot;
    try {
      snapshot = this.deps.groups.getWindowSnapshot(windowId);
    } catch {
      return;
    }

    const hidden: TabId[] = [];
    const ids = new Set<GroupId>();
    for (const view of snapshot.groups) {
      if (!view.group.collapsed || !view.members.length) {
        continue;
      }
      ids.add(view.group.id);
      // v0.1.2: a collapsed group leaves no placeholder in the tab bar.
      // Its pill moves to the in-window menu bar (see GroupLayer); all member
      // tabs are hidden. `placeholders` is kept in TabPort for other hosts.
      for (const member of view.members) {
        hidden.push(member.tabId);
      }
    }

    if (!ids.size) {
      if (this.applied.has(windowId)) {
        try {
          this.deps.tabPort.clearHiddenTabs(windowId);
        } catch {
          // Ignore.
        }
        this.applied.delete(windowId);
        this.signatures.delete(windowId);
      }
      this.nativeCollapsed.delete(windowId);
      return;
    }

    const signature = JSON.stringify({ hidden });
    if (this.signatures.get(windowId) === signature && this.applied.has(windowId)) {
      this.nativeCollapsed.set(windowId, ids);
      return;
    }

    let ok = false;
    try {
      ok = this.deps.tabPort.hideTabs(windowId, hidden, []);
    } catch (error) {
      this.deps.logger.warn("collapse.hide_failed", String(error), { windowId });
      ok = false;
    }
    if (!ok) {
      this.degrade(windowId);
      return;
    }
    if (this.degraded) {
      this.degraded = false;
    }
    this.signatures.set(windowId, signature);
    this.nativeCollapsed.set(windowId, ids);
    this.applied.add(windowId);
  }

  private degrade(windowId: WindowId): void {
    const first = !this.degraded;
    this.degraded = true;
    this.applied.delete(windowId);
    this.nativeCollapsed.delete(windowId);
    this.signatures.delete(windowId);
    this.deps.logger.warn("collapse.degraded", "Native collapse failed; falling back to panel", {
      windowId,
      mode: this.getMode(),
    });
    if (first) {
      this.deps.ui.toast(this.deps.l10n.t("grouptab-collapse-degraded"), "warn");
    }
  }
}
