import {
  GROUP_COLORS,
  isGroupColor,
  type CoreState,
  type Group,
  type GroupColorToken,
  type GroupId,
  type GroupView,
  type TabBinding,
  type TabDescriptor,
  type TabId,
  type TabSnapshot,
  type WindowId,
  type WindowSnapshot,
} from "../../core/domain/types";
import {
  nextBindingOrder,
  nextGroupOrder,
  normalizeBindingOrders,
  normalizeGroupOrders,
} from "../../core/domain/invariants";
import type { TabPort, WindowRef } from "../../core/ports";
import type { Disposable } from "../../kernel/contracts";
import { CommandCancelledError } from "../../kernel/errors";
import type { EventBus } from "../../kernel/event-bus";
import type { ScopedLogger } from "../../kernel/logger";
import type { StateStore } from "../../kernel/state-store";
import type { L10n } from "../../kernel/contracts";
import type {
  CloseGroupsResult,
  CreateGroupInput,
  GroupPatch,
  GroupsService,
  ReconcileResult,
  UndoResult,
} from "./types";

export interface GroupServiceOptions {
  stateStore: StateStore;
  tabPort: TabPort;
  events: EventBus;
  logger: ScopedLogger;
  l10n: L10n;
  now?: () => number;
  newId?: (prefix: string) => string;
}

interface UndoBinding {
  windowId: WindowId;
  tabId: TabId;
  groupId: GroupId;
  order: number;
  descriptor: TabDescriptor;
  boundAt: number;
}

type UndoRecord =
  | { kind: "close"; windowId: WindowId; entries: UndoBinding[]; groupIds: GroupId[] }
  | { kind: "delete"; group: Group; entries: UndoBinding[] };

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function descriptorFromTab(tab: TabSnapshot): TabDescriptor {
  const descriptor: TabDescriptor = { kind: tab.kind, title: tab.title };
  if (tab.itemID !== undefined) {
    descriptor.itemID = tab.itemID;
  }
  if (tab.icon !== undefined) {
    descriptor.icon = tab.icon;
  }
  return descriptor;
}

function defaultNewId(prefix: string): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}-${crypto.randomUUID()}`;
    }
  } catch {
    // Fall through.
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Core grouping service owned by the `groups-core` feature. Owns group CRUD,
 * tab bindings, native contiguity, startup reconciliation, close/undo and the
 * undo stack. It never touches Zotero directly; everything goes through ports.
 */
export class GroupService implements GroupsService {
  private readonly stateStore: StateStore;
  private readonly tabPort: TabPort;
  private readonly events: EventBus;
  private readonly logger: ScopedLogger;
  private readonly l10n: L10n;
  private readonly now: () => number;
  private readonly newId: (prefix: string) => string;
  private readonly listeners = new Set<() => void>();
  private readonly reconciledWindows = new Set<WindowId>();
  private readonly undoStack: UndoRecord[] = [];
  private syncTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private readonly tabSubscription: Disposable;

  constructor(options: GroupServiceOptions) {
    this.stateStore = options.stateStore;
    this.tabPort = options.tabPort;
    this.events = options.events;
    this.logger = options.logger;
    this.l10n = options.l10n;
    this.now = options.now ?? (() => Date.now());
    this.newId = options.newId ?? defaultNewId;
    this.tabSubscription = this.tabPort.onTabsChanged(() => this.scheduleSync());
  }

  dispose(): void {
    this.disposed = true;
    this.tabSubscription.dispose();
    if (this.syncTimer !== undefined) {
      clearTimeout(this.syncTimer);
      this.syncTimer = undefined;
    }
    this.listeners.clear();
  }

  listWindows(): WindowRef[] {
    return this.tabPort.listWindows();
  }

  subscribe(listener: () => void): Disposable {
    this.listeners.add(listener);
    return {
      dispose: () => {
        this.listeners.delete(listener);
      },
    };
  }

  getGroup(groupId: GroupId): Group | undefined {
    const group = this.stateStore.peek().core.groups[groupId];
    return group ? clone(group) : undefined;
  }

  getGroupView(windowId: WindowId, groupId: GroupId): GroupView | undefined {
    return this.getWindowSnapshot(windowId).groups.find((view) => view.group.id === groupId);
  }

  getWindowSnapshot(windowId: WindowId): WindowSnapshot {
    const state = this.stateStore.peek();
    const liveTabs = this.tabPort.listTabs(windowId);
    const liveById = new Map(liveTabs.map((tab) => [tab.tabId, tab]));
    const selectedTabId = liveTabs.find((tab) => tab.selected)?.tabId ?? null;
    const rawBindings = state.core.bindings[windowId] ?? {};
    const activeBindings: TabBinding[] = [];
    let orphanedCount = 0;
    for (const binding of Object.values(rawBindings)) {
      if (binding.orphaned || !liveById.has(binding.tabId)) {
        orphanedCount += 1;
      } else {
        activeBindings.push(clone(binding));
      }
    }
    activeBindings.sort((a, b) => a.order - b.order || a.boundAt - b.boundAt);
    const boundTabIds = new Set(activeBindings.map((binding) => binding.tabId));

    const groups = Object.values(state.core.groups)
      .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
      .map((group) => {
        const members = activeBindings.filter((binding) => binding.groupId === group.id);
        return {
          group: clone(group),
          members,
          memberCount: members.length,
        } satisfies GroupView;
      });

    return {
      windowId,
      groups,
      bindings: activeBindings,
      ungrouped: liveTabs.filter((tab) => !tab.pinned && !boundTabIds.has(tab.tabId)),
      pinned: liveTabs.filter((tab) => tab.pinned),
      liveTabs,
      orphanedCount,
      selectedTabId,
    };
  }

  async reconcileAll(): Promise<void> {
    const windows = this.tabPort.listWindows();
    for (const ref of windows) {
      try {
        await this.reconcileWindow(ref.windowId);
      } catch (error) {
        this.logger.error("reconcile.window_failed", String(error), { windowId: ref.windowId });
      }
    }
  }

  async reconcileWindow(windowId: WindowId): Promise<ReconcileResult> {
    const liveTabs = this.tabPort.listTabs(windowId);
    const state = this.stateStore.peek();
    const groups = state.core.groups;
    const savedRaw = state.core.bindings[windowId] ?? {};
    const saved = Object.values(savedRaw)
      .filter((binding) => Boolean(groups[binding.groupId]))
      .map((binding) => clone(binding));

    if (!liveTabs.length && saved.length) {
      // Zotero may not have restored session tabs yet; never orphan prematurely.
      this.logger.warn("reconcile.deferred", "No live tabs yet; deferring reconciliation", {
        windowId,
        saved: saved.length,
      });
      return { windowId, restored: 0, orphaned: 0, unmatched: 0 };
    }

    const savedByTabId = new Map(saved.map((binding) => [binding.tabId, binding]));
    const used = new Set<TabBinding>();
    const next: Record<TabId, TabBinding> = {};
    const now = this.now();
    const bind = (tab: TabSnapshot, binding: TabBinding) => {
      next[tab.tabId] = {
        windowId,
        tabId: tab.tabId,
        groupId: binding.groupId,
        order: binding.order,
        descriptor: descriptorFromTab(tab),
        boundAt: binding.boundAt,
      };
      used.add(binding);
    };
    const makeBinding = (
      tab: TabSnapshot,
      groupId: GroupId,
      order: number,
      boundAt = now,
    ): TabBinding => ({
      windowId,
      tabId: tab.tabId,
      groupId,
      order,
      descriptor: descriptorFromTab(tab),
      boundAt,
    });

    // Pass 1: trust tab.data.groupTab hints written by this plugin.
    for (const tab of liveTabs) {
      if (tab.pinned || next[tab.tabId]) {
        continue;
      }
      const hint = tab.hint;
      if (!hint) {
        continue;
      }
      if (!groups[hint.groupId]) {
        this.tabPort.setGroupHint(windowId, tab.tabId, null);
        continue;
      }
      const savedMatch = savedByTabId.get(tab.tabId);
      if (savedMatch && savedMatch.groupId === hint.groupId && !used.has(savedMatch)) {
        bind(tab, savedMatch);
      } else {
        next[tab.tabId] = makeBinding(tab, hint.groupId, hint.order);
      }
    }

    // Pass 2: same tabId (same-process reload / window remount).
    for (const tab of liveTabs) {
      if (tab.pinned || next[tab.tabId]) {
        continue;
      }
      const savedMatch = savedByTabId.get(tab.tabId);
      if (savedMatch && !used.has(savedMatch)) {
        bind(tab, savedMatch);
      }
    }

    // Pass 3: descriptor fingerprint for reader/note tabs.
    const remainingSaved = () =>
      saved.filter((binding) => !used.has(binding) && !next[binding.tabId]);
    for (const tab of liveTabs) {
      if (tab.pinned || next[tab.tabId] || tab.kind === "library") {
        continue;
      }
      const candidates = remainingSaved().sort(
        (a, b) => a.order - b.order || a.boundAt - b.boundAt,
      );
      const match = candidates.find((binding) => {
        if (binding.descriptor.kind !== tab.kind) {
          return false;
        }
        if (tab.itemID !== undefined && binding.descriptor.itemID !== undefined) {
          return tab.itemID === binding.descriptor.itemID;
        }
        return Boolean(tab.title) && binding.descriptor.title === tab.title;
      });
      if (match) {
        bind(tab, match);
      }
    }

    // Pass 4: library tabs by title, then by window order.
    for (const tab of liveTabs) {
      if (tab.pinned || next[tab.tabId] || tab.kind !== "library") {
        continue;
      }
      const candidates = remainingSaved().filter((b) => b.descriptor.kind === "library");
      const byTitle = candidates.find(
        (binding) => Boolean(tab.title) && binding.descriptor.title === tab.title,
      );
      if (byTitle) {
        bind(tab, byTitle);
      }
    }
    for (const tab of liveTabs) {
      if (tab.pinned || next[tab.tabId] || tab.kind !== "library") {
        continue;
      }
      const candidate = remainingSaved()
        .filter((b) => b.descriptor.kind === "library")
        .sort((a, b) => a.order - b.order || a.boundAt - b.boundAt)[0];
      if (candidate) {
        bind(tab, candidate);
      }
    }

    // Remaining saved bindings become orphaned, unless their key is reused.
    let orphaned = 0;
    for (const binding of saved) {
      if (used.has(binding)) {
        continue;
      }
      if (next[binding.tabId]) {
        continue;
      }
      next[binding.tabId] = { ...binding, orphaned: true };
      orphaned += 1;
    }

    // Normalize per-group order for restored bindings only.
    const byGroup = new Map<GroupId, TabBinding[]>();
    for (const binding of Object.values(next)) {
      if (binding.orphaned) {
        continue;
      }
      const list = byGroup.get(binding.groupId) ?? [];
      list.push(binding);
      byGroup.set(binding.groupId, list);
    }
    for (const list of byGroup.values()) {
      list.sort((a, b) => a.order - b.order || a.boundAt - b.boundAt);
      list.forEach((binding, index) => {
        binding.order = index;
      });
    }

    const oldJson = JSON.stringify(state.core.bindings[windowId] ?? {});
    const newJson = JSON.stringify(next);
    if (oldJson !== newJson) {
      this.stateStore.mutate((draft) => {
        if (Object.keys(next).length) {
          draft.core.bindings[windowId] = next;
        } else {
          delete draft.core.bindings[windowId];
        }
      });
    }

    // Repair session hints for restored tabs.
    for (const tab of liveTabs) {
      const binding = next[tab.tabId];
      if (!binding || binding.orphaned) {
        continue;
      }
      if (
        !tab.hint ||
        tab.hint.groupId !== binding.groupId ||
        tab.hint.order !== binding.order
      ) {
        this.tabPort.setGroupHint(windowId, tab.tabId, {
          groupId: binding.groupId,
          order: binding.order,
          v: 1,
        });
      }
    }

    this.reconciledWindows.add(windowId);
    const restored = Object.values(next).filter((binding) => !binding.orphaned).length;
    const boundIds = new Set(
      Object.values(next)
        .filter((binding) => !binding.orphaned)
        .map((binding) => binding.tabId),
    );
    const unmatched = liveTabs.filter((tab) => !tab.pinned && !boundIds.has(tab.tabId)).length;

    const result: ReconcileResult = { windowId, restored, orphaned, unmatched };
    this.logger.info("reconcile.done", "Window bindings reconciled", { ...result });
    await this.events.emit("bindings:reconciled", { ...result });
    this.notify();
    return result;
  }

  syncLiveTabs(): void {
    if (this.disposed) {
      return;
    }
    const state = this.stateStore.peek();
    const windows = this.tabPort.listWindows();
    const openIds = new Set(windows.map((ref) => ref.windowId));
    const nextBindings: CoreState["bindings"] = {};
    let changed = false;
    const closed: Array<{ windowId: WindowId; tabId: TabId; groupId: GroupId }> = [];

    for (const ref of windows) {
      const liveTabs = this.tabPort.listTabs(ref.windowId);
      const liveById = new Map(liveTabs.map((tab) => [tab.tabId, tab]));
      const current = state.core.bindings[ref.windowId] ?? {};
      const working: Record<TabId, TabBinding> = {};
      for (const [tabId, binding] of Object.entries(current)) {
        const tab = liveById.get(tabId);
        if (!tab) {
          if (binding.orphaned || !this.reconciledWindows.has(ref.windowId)) {
            working[tabId] = binding;
          } else {
            closed.push({ windowId: ref.windowId, tabId, groupId: binding.groupId });
            changed = true;
          }
          continue;
        }
        const descriptor = descriptorFromTab(tab);
        if (JSON.stringify(descriptor) !== JSON.stringify(binding.descriptor) || binding.orphaned) {
          working[tabId] = { ...binding, descriptor, orphaned: false };
          changed = true;
        } else {
          working[tabId] = binding;
        }
      }
      if (Object.keys(working).length) {
        nextBindings[ref.windowId] = working;
      } else if (Object.keys(current).length) {
        changed = true;
      }
    }
    for (const [windowId, byTab] of Object.entries(state.core.bindings)) {
      if (!openIds.has(windowId) && !(windowId in nextBindings)) {
        nextBindings[windowId] = byTab;
      }
    }

    if (changed) {
      this.stateStore.mutate((draft) => {
        draft.core.bindings = nextBindings;
      });
      for (const item of closed) {
        this.logger.debug("tab.closed", "Removed binding for closed tab", {
          windowId: item.windowId,
          tabId: item.tabId,
          groupId: item.groupId,
        });
        void this.events.emit("tab:unbound", {
          windowId: item.windowId,
          tabId: item.tabId,
          groupId: item.groupId,
          reason: "tab-closed",
        });
        void this.events.emit("tab:closed", {
          windowId: item.windowId,
          tabId: item.tabId,
          groupId: item.groupId,
        });
      }
    }
    this.notify();
  }

  detachWindow(windowId: WindowId): void {
    this.reconciledWindows.delete(windowId);
    const state = this.stateStore.peek();
    if (!state.core.bindings[windowId]) {
      this.tabPort.clearHiddenTabs(windowId);
      return;
    }
    this.stateStore.mutate((draft) => {
      delete draft.core.bindings[windowId];
    });
    this.tabPort.clearHiddenTabs(windowId);
    this.logger.info("window.detached", "Removed bindings for closed window", { windowId });
    this.notify();
  }

  async createGroup(input: CreateGroupInput = {}): Promise<Group> {
    const now = this.now();
    const state = this.stateStore.peek();
    const count = Object.keys(state.core.groups).length;
    const color: GroupColorToken =
      input.color && isGroupColor(input.color)
        ? input.color
        : (GROUP_COLORS[count % GROUP_COLORS.length] ?? "blue");
    const name = (input.name ?? "").trim() || this.l10n.t("grouptab-group-default-name", { n: count + 1 });
    const requestedId = typeof input.id === "string" ? input.id.trim() : "";
    if (requestedId && state.core.groups[requestedId]) {
      throw new Error(`Group already exists: ${requestedId}`);
    }
    const draft: Group = {
      id: requestedId || this.newId("g"),
      name,
      color,
      order: nextGroupOrder(state.core),
      collapsed: false,
      locked: false,
      createdAt:
        typeof input.createdAt === "number" && Number.isFinite(input.createdAt)
          ? input.createdAt
          : now,
      updatedAt: now,
    };
    if (input.icon) {
      draft.icon = input.icon;
    }
    if (input.description) {
      draft.description = input.description;
    }

    const before = await this.events.emit("group:beforeCreate", { draft: clone(draft) });
    if (before.cancelled) {
      throw new CommandCancelledError(before.reason ?? "cancelled");
    }
    const patched = (before.payload.draft ?? draft) as Group;
    const finalGroup: Group = {
      ...draft,
      ...patched,
      id: draft.id,
      createdAt: draft.createdAt,
      updatedAt: now,
    };
    if (!finalGroup.name || !finalGroup.name.trim()) {
      finalGroup.name = name;
    }
    if (!isGroupColor(finalGroup.color)) {
      finalGroup.color = color;
    }

    this.stateStore.mutate((stateDraft) => {
      stateDraft.core.groups[finalGroup.id] = finalGroup;
      normalizeGroupOrders(stateDraft.core.groups);
    });
    this.logger.info("group.created", "Group created", {
      groupId: finalGroup.id,
      color: finalGroup.color,
    });
    await this.events.emit("group:created", { group: clone(finalGroup) });
    this.notify();

    const explicitTabIds = Array.isArray(input.tabIds)
      ? [...new Set(input.tabIds.filter((id) => typeof id === "string" && id.length > 0))]
      : [];
    if (explicitTabIds.length) {
      for (const tabId of explicitTabIds) {
        const windowId = input.windowId ?? this.findTabWindow(tabId)?.windowId;
        if (!windowId) {
          continue;
        }
        const tab = this.tabPort.listTabs(windowId).find((item) => item.tabId === tabId);
        if (tab && !tab.pinned) {
          // bindTab moves tabs that already belong to another group.
          await this.bindTab(windowId, tabId, finalGroup.id);
        }
      }
    } else if (input.bindActive !== false) {
      let windowId = input.windowId;
      let tabId = input.tabId;
      if (!tabId) {
        const targetWindow =
          (windowId && this.tabPort.getWindow(windowId)) ||
          this.tabPort.listWindows()[0]?.window;
        if (targetWindow) {
          windowId = windowId ?? this.tabPort.getWindowId(targetWindow);
          tabId = this.tabPort.getSelectedTabId(windowId) ?? undefined;
        }
      } else if (!windowId) {
        windowId = this.findTabWindow(tabId)?.windowId;
      }
      if (windowId && tabId) {
        const tab = this.tabPort.listTabs(windowId).find((item) => item.tabId === tabId);
        const alreadyBound = Boolean(this.stateStore.peek().core.bindings[windowId]?.[tabId]);
        if (tab && !tab.pinned && !alreadyBound) {
          await this.bindTab(windowId, tabId, finalGroup.id);
        }
      }
    }
    return clone(finalGroup);
  }

  async updateGroup(groupId: GroupId, patch: GroupPatch): Promise<Group> {
    const current = this.stateStore.peek().core.groups[groupId];
    if (!current) {
      throw new Error(`Group not found: ${groupId}`);
    }
    const before = await this.events.emit("group:beforeUpdate", {
      groupId,
      patch: clone(patch),
    });
    if (before.cancelled) {
      throw new CommandCancelledError(before.reason ?? "cancelled");
    }
    const effective = (before.payload.patch ?? patch) as GroupPatch;
    const applied: GroupPatch = {};
    if (effective.name !== undefined) {
      const name = String(effective.name).trim();
      if (!name) {
        throw new Error("Group name cannot be empty");
      }
      applied.name = name;
    }
    if (effective.color !== undefined) {
      if (!isGroupColor(effective.color)) {
        throw new Error(`Invalid group color: ${String(effective.color)}`);
      }
      applied.color = effective.color;
    }
    if (effective.icon !== undefined) {
      applied.icon = String(effective.icon);
    }
    if (effective.description !== undefined) {
      applied.description = String(effective.description);
    }
    if (effective.collapsed !== undefined) {
      applied.collapsed = Boolean(effective.collapsed);
    }
    if (effective.locked !== undefined) {
      applied.locked = Boolean(effective.locked);
    }
    if (effective.parentId !== undefined) {
      if (effective.parentId === groupId) {
        throw new Error("A group cannot be its own parent");
      }
      applied.parentId = effective.parentId;
    }
    if (effective.order !== undefined) {
      applied.order = Number(effective.order);
    }

    let updated: Group | undefined;
    this.stateStore.mutate((draft) => {
      const group = draft.core.groups[groupId];
      if (!group) {
        return;
      }
      Object.assign(group, applied);
      group.updatedAt = this.now();
      updated = clone(group);
    });
    if (!updated) {
      throw new Error(`Group not found: ${groupId}`);
    }
    this.logger.info("group.updated", "Group updated", {
      groupId,
      fields: Object.keys(applied),
    });
    await this.events.emit("group:updated", { group: clone(updated), patch: applied });
    this.notify();
    return clone(updated);
  }

  async reorderGroup(groupId: GroupId, delta: number): Promise<void> {
    const state = this.stateStore.peek();
    const sorted = Object.values(state.core.groups).sort(
      (a, b) => a.order - b.order || a.createdAt - b.createdAt,
    );
    const index = sorted.findIndex((group) => group.id === groupId);
    const target = index + (delta < 0 ? -1 : 1);
    if (index < 0 || target < 0 || target >= sorted.length) {
      return;
    }
    const a = sorted[index];
    const b = sorted[target];
    if (!a || !b) {
      return;
    }
    const now = this.now();
    this.stateStore.mutate((draft) => {
      const ga = draft.core.groups[a.id];
      const gb = draft.core.groups[b.id];
      if (!ga || !gb) {
        return;
      }
      const tmp = ga.order;
      ga.order = gb.order;
      gb.order = tmp;
      ga.updatedAt = now;
      gb.updatedAt = now;
    });
    this.notify();
  }

  async deleteGroup(groupId: GroupId): Promise<void> {
    const current = this.stateStore.peek().core.groups[groupId];
    if (!current) {
      throw new Error(`Group not found: ${groupId}`);
    }
    const before = await this.events.emit("group:beforeDelete", {
      groupId,
      strategy: "unbind",
      force: false,
    });
    if (before.cancelled) {
      throw new CommandCancelledError(before.reason ?? "cancelled");
    }

    const state = this.stateStore.peek();
    const entries: UndoBinding[] = [];
    for (const [windowId, byTab] of Object.entries(state.core.bindings)) {
      for (const binding of Object.values(byTab)) {
        if (binding.groupId === groupId && !binding.orphaned) {
          entries.push({
            windowId,
            tabId: binding.tabId,
            groupId,
            order: binding.order,
            descriptor: clone(binding.descriptor),
            boundAt: binding.boundAt,
          });
        }
      }
    }
    this.pushUndo({ kind: "delete", group: clone(current), entries });

    this.stateStore.mutate((draft) => {
      delete draft.core.groups[groupId];
      normalizeGroupOrders(draft.core.groups);
      for (const [windowId, byTab] of Object.entries(draft.core.bindings)) {
        let touched = false;
        for (const [tabId, binding] of Object.entries(byTab)) {
          if (binding.groupId === groupId) {
            delete byTab[tabId];
            touched = true;
          }
        }
        if (touched) {
          normalizeBindingOrders(byTab, groupId);
          if (!Object.keys(byTab).length) {
            delete draft.core.bindings[windowId];
          }
        }
      }
    });

    for (const entry of entries) {
      this.tabPort.setGroupHint(entry.windowId, entry.tabId, null);
    }
    this.logger.info("group.deleted", "Group deleted", {
      groupId,
      affectedBindings: entries.length,
    });
    await this.events.emit("group:deleted", { groupId, affectedBindings: entries.length });
    for (const entry of entries) {
      await this.events.emit("tab:unbound", {
        windowId: entry.windowId,
        tabId: entry.tabId,
        groupId,
        reason: "group-deleted",
      });
    }
    this.notify();
  }

  async bindTab(windowId: WindowId, tabId: TabId, groupId: GroupId): Promise<TabBinding> {
    const state = this.stateStore.peek();
    if (!state.core.groups[groupId]) {
      throw new Error(`Group not found: ${groupId}`);
    }
    const existing = state.core.bindings[windowId]?.[tabId];
    if (existing && existing.groupId === groupId && !existing.orphaned) {
      return clone(existing);
    }
    const beforeTab = this.tabPort.listTabs(windowId).find((tab) => tab.tabId === tabId);
    if (!beforeTab) {
      throw new Error(`Tab not found: ${windowId}/${tabId}`);
    }
    if (beforeTab.pinned) {
      throw new Error("Pinned tabs cannot be grouped");
    }
    // Ask interceptors (e.g. group-lock) before touching the old binding so a
    // blocked move never leaves the tab ungrouped.
    const before = await this.events.emit("tab:beforeBind", { windowId, tabId, groupId });
    if (before.cancelled) {
      throw new CommandCancelledError(before.reason ?? "cancelled");
    }
    const latest = this.stateStore.peek().core.bindings[windowId]?.[tabId];
    if (latest && latest.groupId !== groupId) {
      await this.unbindTab(windowId, tabId, "move");
    }
    // Re-validate after async interceptors.
    const freshState = this.stateStore.peek();
    if (!freshState.core.groups[groupId]) {
      throw new Error(`Group not found: ${groupId}`);
    }
    const tab = this.tabPort.listTabs(windowId).find((item) => item.tabId === tabId);
    if (!tab || tab.pinned) {
      throw new Error(`Tab is no longer available: ${tabId}`);
    }

    let created!: TabBinding;
    this.stateStore.mutate((draft) => {
      const byTab = draft.core.bindings[windowId] ?? {};
      const order = nextBindingOrder(byTab, groupId);
      created = {
        windowId,
        tabId,
        groupId,
        order,
        descriptor: descriptorFromTab(tab),
        boundAt: this.now(),
      };
      byTab[tabId] = created;
      draft.core.bindings[windowId] = byTab;
      normalizeBindingOrders(byTab, groupId);
    });
    this.tabPort.setGroupHint(windowId, tabId, {
      groupId,
      order: created.order,
      v: 1,
    });
    await this.arrangeGroup(windowId, groupId);
    this.logger.info("tab.bound", "Tab bound to group", { windowId, tabId, groupId });
    await this.events.emit("tab:bound", { binding: clone(created) });
    this.notify();
    return clone(created);
  }

  async unbindTab(windowId: WindowId, tabId: TabId, reason = "manual"): Promise<void> {
    const state = this.stateStore.peek();
    const binding = state.core.bindings[windowId]?.[tabId];
    if (!binding) {
      return;
    }
    const before = await this.events.emit("tab:beforeUnbind", {
      windowId,
      tabId,
      groupId: binding.groupId,
      reason,
    });
    if (before.cancelled) {
      throw new CommandCancelledError(before.reason ?? "cancelled");
    }
    const fresh = this.stateStore.peek().core.bindings[windowId]?.[tabId];
    if (!fresh) {
      return;
    }
    const groupId = fresh.groupId;
    this.stateStore.mutate((draft) => {
      const byTab = draft.core.bindings[windowId];
      if (!byTab) {
        return;
      }
      delete byTab[tabId];
      normalizeBindingOrders(byTab, groupId);
      if (!Object.keys(byTab).length) {
        delete draft.core.bindings[windowId];
      }
    });
    this.tabPort.setGroupHint(windowId, tabId, null);
    this.logger.info("tab.unbound", "Tab removed from group", { windowId, tabId, groupId, reason });
    await this.events.emit("tab:unbound", { windowId, tabId, groupId, reason });
    this.notify();
  }

  async bindTabs(
    windowId: WindowId,
    tabIds: TabId[],
    groupId: GroupId,
  ): Promise<{ bound: number; skipped: number }> {
    if (!this.stateStore.peek().core.groups[groupId]) {
      throw new Error(`Group not found: ${groupId}`);
    }
    const unique = [...new Set(tabIds.filter((id) => typeof id === "string" && id.length > 0))];
    const live = new Map(this.tabPort.listTabs(windowId).map((tab) => [tab.tabId, tab]));
    const candidates = unique.filter((tabId) => {
      const tab = live.get(tabId);
      return Boolean(tab && !tab.pinned);
    });
    if (!candidates.length) {
      return { bound: 0, skipped: unique.length };
    }
    // Pre-check once so a locked target group blocks before any tab is moved.
    const first = candidates[0]!;
    const existing = this.stateStore.peek().core.bindings[windowId]?.[first];
    if (!existing || existing.groupId !== groupId) {
      const gate = await this.events.emit("tab:beforeBind", {
        windowId,
        tabId: first,
        groupId,
      });
      if (gate.cancelled) {
        throw new CommandCancelledError(gate.reason ?? "cancelled");
      }
    }
    let bound = 0;
    let skipped = unique.length - candidates.length;
    for (const tabId of candidates) {
      try {
        await this.bindTab(windowId, tabId, groupId);
        bound += 1;
      } catch (error) {
        if (error instanceof CommandCancelledError) {
          if (bound === 0) {
            throw error;
          }
          skipped += 1;
          break;
        }
        skipped += 1;
      }
    }
    this.logger.info("group.tabs_bound", "Tabs bound to group", {
      windowId,
      groupId,
      bound,
      skipped,
    });
    return { bound, skipped };
  }

  async unbindTabs(
    windowId: WindowId,
    tabIds: TabId[],
    reason = "manual",
  ): Promise<{ unbound: number }> {
    const unique = [...new Set(tabIds.filter((id) => typeof id === "string" && id.length > 0))];
    const state = this.stateStore.peek();
    const boundIds = unique.filter((tabId) => Boolean(state.core.bindings[windowId]?.[tabId]));
    if (!boundIds.length) {
      return { unbound: 0 };
    }
    const firstBinding = state.core.bindings[windowId]?.[boundIds[0]!];
    if (firstBinding) {
      const gate = await this.events.emit("tab:beforeUnbind", {
        windowId,
        tabId: boundIds[0]!,
        groupId: firstBinding.groupId,
        reason,
      });
      if (gate.cancelled) {
        throw new CommandCancelledError(gate.reason ?? "cancelled");
      }
    }
    let unbound = 0;
    for (const tabId of boundIds) {
      try {
        await this.unbindTab(windowId, tabId, reason);
        unbound += 1;
      } catch (error) {
        if (error instanceof CommandCancelledError) {
          if (unbound === 0) {
            throw error;
          }
          break;
        }
        throw error;
      }
    }
    this.logger.info("group.tabs_unbound", "Tabs removed from groups", {
      windowId,
      unbound,
      reason,
    });
    return { unbound };
  }

  async reorderGroupMembers(
    windowId: WindowId,
    groupId: GroupId,
    orderedTabIds: TabId[],
  ): Promise<TabId[]> {
    const state = this.stateStore.peek();
    if (!state.core.groups[groupId]) {
      throw new Error(`Group not found: ${groupId}`);
    }
    const liveIds = new Set(this.tabPort.listTabs(windowId).map((tab) => tab.tabId));
    const current = Object.values(state.core.bindings[windowId] ?? {})
      .filter(
        (binding) =>
          binding.groupId === groupId && !binding.orphaned && liveIds.has(binding.tabId),
      )
      .sort((a, b) => a.order - b.order || a.boundAt - b.boundAt)
      .map((binding) => binding.tabId);
    if (current.length < 2) {
      return current;
    }
    const seen = new Set<TabId>();
    const nextOrder: TabId[] = [];
    for (const tabId of orderedTabIds) {
      if (current.includes(tabId) && !seen.has(tabId)) {
        seen.add(tabId);
        nextOrder.push(tabId);
      }
    }
    for (const tabId of current) {
      if (!seen.has(tabId)) {
        seen.add(tabId);
        nextOrder.push(tabId);
      }
    }
    const before = await this.events.emit("group:beforeReorder", {
      windowId,
      groupId,
      tabIds: [...nextOrder],
    });
    if (before.cancelled) {
      throw new CommandCancelledError(before.reason ?? "cancelled");
    }
    this.stateStore.mutate((draft) => {
      const byTab = draft.core.bindings[windowId];
      if (!byTab) {
        return;
      }
      nextOrder.forEach((tabId, index) => {
        const binding = byTab[tabId];
        if (binding && binding.groupId === groupId) {
          binding.order = index;
        }
      });
    });
    nextOrder.forEach((tabId, index) => {
      this.tabPort.setGroupHint(windowId, tabId, { groupId, order: index, v: 1 });
    });
    await this.arrangeGroup(windowId, groupId);
    this.logger.info("group.members_reordered", "Group members reordered", {
      windowId,
      groupId,
      count: nextOrder.length,
    });
    await this.events.emit("group:members_reordered", {
      windowId,
      groupId,
      order: [...nextOrder],
    });
    this.notify();
    return nextOrder;
  }

  async closeGroup(windowId: WindowId, groupId: GroupId): Promise<CloseGroupsResult> {
    const group = this.stateStore.peek().core.groups[groupId];
    if (!group) {
      throw new Error(`Group not found: ${groupId}`);
    }
    const bindings = this.liveGroupBindings(windowId, groupId);
    if (!bindings.length) {
      return { closedTabs: 0, groups: 0, undoable: false };
    }
    const tabIds = bindings.map((binding) => binding.tabId);
    const before = await this.events.emit("group:beforeClose", { groupId, windowId, tabIds });
    if (before.cancelled) {
      throw new CommandCancelledError(before.reason ?? "cancelled");
    }
    return this.closeEntries(windowId, [{ group, bindings }]);
  }

  async closeOtherGroups(windowId: WindowId, groupId: GroupId): Promise<CloseGroupsResult> {
    const state = this.stateStore.peek();
    if (!state.core.groups[groupId]) {
      throw new Error(`Group not found: ${groupId}`);
    }
    const byTab = state.core.bindings[windowId] ?? {};
    const otherGroupIds = [
      ...new Set(
        Object.values(byTab)
          .filter((binding) => !binding.orphaned && binding.groupId !== groupId)
          .map((binding) => binding.groupId),
      ),
    ];
    const entries: Array<{ group: Group; bindings: TabBinding[] }> = [];
    for (const otherId of otherGroupIds) {
      const group = state.core.groups[otherId];
      if (!group) {
        continue;
      }
      const bindings = this.liveGroupBindings(windowId, otherId);
      if (!bindings.length) {
        continue;
      }
      const before = await this.events.emit("group:beforeClose", {
        groupId: otherId,
        windowId,
        tabIds: bindings.map((binding) => binding.tabId),
      });
      if (before.cancelled) {
        throw new CommandCancelledError(before.reason ?? "cancelled");
      }
      entries.push({ group, bindings });
    }
    if (!entries.length) {
      return { closedTabs: 0, groups: 0, undoable: false };
    }
    return this.closeEntries(windowId, entries);
  }

  async focusGroup(windowId: WindowId, groupId: GroupId): Promise<void> {
    const bindings = this.liveGroupBindings(windowId, groupId);
    const first = bindings[0];
    if (!first) {
      return;
    }
    await this.tabPort.select(windowId, first.tabId);
    this.notify();
  }

  async undoLast(): Promise<UndoResult> {
    const record = this.undoStack.pop();
    if (!record) {
      return { kind: "none", restored: 0 };
    }
    try {
      if (record.kind === "delete") {
        const restored = await this.undoDelete(record);
        return { kind: "delete", restored };
      }
      const restored = await this.undoClose(record);
      if (restored === 0) {
        this.pushUndo(record);
      }
      return { kind: "close", restored };
    } catch (error) {
      this.pushUndo(record);
      throw error;
    }
  }

  getUndoCount(): number {
    return this.undoStack.length;
  }

  // ---------------------------------------------------------------- internal

  private async closeEntries(
    windowId: WindowId,
    entries: Array<{ group: Group; bindings: TabBinding[] }>,
  ): Promise<CloseGroupsResult> {
    const tabIds = [...new Set(entries.flatMap((entry) => entry.bindings.map((b) => b.tabId)))];
    const undoEntries: UndoBinding[] = entries.flatMap((entry) =>
      entry.bindings.map((binding) => ({
        windowId,
        tabId: binding.tabId,
        groupId: entry.group.id,
        order: binding.order,
        descriptor: clone(binding.descriptor),
        boundAt: binding.boundAt,
      })),
    );
    const record: UndoRecord = {
      kind: "close",
      windowId,
      entries: undoEntries,
      groupIds: entries.map((entry) => entry.group.id),
    };

    await this.tabPort.close(windowId, tabIds);
    this.pushUndo(record);

    this.stateStore.mutate((draft) => {
      const byTab = draft.core.bindings[windowId];
      if (!byTab) {
        return;
      }
      for (const tabId of tabIds) {
        const binding = byTab[tabId];
        if (binding) {
          delete byTab[tabId];
        }
      }
      for (const groupId of new Set(undoEntries.map((entry) => entry.groupId))) {
        normalizeBindingOrders(byTab, groupId);
      }
      if (!Object.keys(byTab).length) {
        delete draft.core.bindings[windowId];
      }
    });

    for (const entry of undoEntries) {
      await this.events.emit("tab:unbound", {
        windowId,
        tabId: entry.tabId,
        groupId: entry.groupId,
        reason: "group-close",
      });
      await this.events.emit("tab:closed", {
        windowId,
        tabId: entry.tabId,
        groupId: entry.groupId,
      });
    }
    this.logger.info("group.closed", "Group tabs closed", {
      windowId,
      groups: entries.length,
      tabs: tabIds.length,
    });
    this.notify();
    return { closedTabs: tabIds.length, groups: entries.length, undoable: true };
  }

  private async undoClose(record: Extract<UndoRecord, { kind: "close" }>): Promise<number> {
    const expectedUndoable = record.entries.filter(
      (entry) => entry.descriptor.kind === "reader" || entry.descriptor.kind === "note",
    ).length;
    if (!expectedUndoable) {
      this.logger.warn("undo.close_unsupported", "Closed group had no restorable reader/note tabs");
      return 0;
    }
    const beforeIds = new Set(this.tabPort.listTabs(record.windowId).map((tab) => tab.tabId));
    const collectNew = (): TabSnapshot[] => {
      const live = this.tabPort.listTabs(record.windowId);
      const bound = new Set(
        Object.values(this.stateStore.peek().core.bindings[record.windowId] ?? {})
          .filter((binding) => !binding.orphaned)
          .map((binding) => binding.tabId),
      );
      return live
        .filter((tab) => !beforeIds.has(tab.tabId) && !tab.pinned && !bound.has(tab.tabId))
        .sort((a, b) => a.index - b.index);
    };

    // Zotero_Tabs.undoClose pops the last history entry, which contains every
    // tab closed by our close() call, and reopens them asynchronously.
    await this.tabPort.undoClose(record.windowId);
    let newTabs = collectNew();
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && newTabs.length < expectedUndoable) {
      await delay(60);
      newTabs = collectNew();
    }
    if (newTabs.length) {
      // Give restored tabs a moment to report final kinds / titles.
      await delay(80);
      newTabs = collectNew();
    }
    if (!newTabs.length) {
      this.logger.warn("undo.close_no_tabs", "Zotero did not reopen any tabs");
      return 0;
    }

    const usedTabs = new Set<TabId>();
    const created: TabBinding[] = [];
    const groups = this.stateStore.peek().core.groups;
    for (const entry of record.entries) {
      if (!groups[entry.groupId]) {
        continue;
      }
      const tab = newTabs.find((candidate) => {
        if (usedTabs.has(candidate.tabId) || candidate.kind !== entry.descriptor.kind) {
          return false;
        }
        if (entry.descriptor.itemID !== undefined && candidate.itemID !== undefined) {
          return candidate.itemID === entry.descriptor.itemID;
        }
        return Boolean(entry.descriptor.title) && candidate.title === entry.descriptor.title;
      });
      if (!tab) {
        continue;
      }
      usedTabs.add(tab.tabId);
      created.push({
        windowId: record.windowId,
        tabId: tab.tabId,
        groupId: entry.groupId,
        order: entry.order,
        descriptor: descriptorFromTab(tab),
        boundAt: entry.boundAt,
      });
    }
    if (created.length < record.entries.length) {
      this.logger.warn("undo.close_partial", "Some restored tabs did not match group bindings", {
        expected: record.entries.length,
        restored: created.length,
        reopened: newTabs.map((tab) => ({
          tabId: tab.tabId,
          kind: tab.kind,
          rawType: tab.rawType,
          itemID: tab.itemID ?? null,
          pinned: tab.pinned,
          index: tab.index,
        })),
        entries: record.entries.map((entry) => ({
          kind: entry.descriptor.kind,
          itemID: entry.descriptor.itemID ?? null,
        })),
      });
    }
    if (!created.length) {
      this.logger.warn("undo.close_no_match", "Reopened tabs did not match closed group descriptors");
      return 0;
    }

    this.stateStore.mutate((draft) => {
      const byTab = draft.core.bindings[record.windowId] ?? {};
      for (const binding of created) {
        byTab[binding.tabId] = binding;
      }
      draft.core.bindings[record.windowId] = byTab;
      for (const groupId of new Set(created.map((binding) => binding.groupId))) {
        normalizeBindingOrders(byTab, groupId);
      }
    });
    for (const binding of created) {
      this.tabPort.setGroupHint(record.windowId, binding.tabId, {
        groupId: binding.groupId,
        order: binding.order,
        v: 1,
      });
      await this.events.emit("tab:bound", { binding: clone(binding) });
    }
    for (const groupId of new Set(created.map((binding) => binding.groupId))) {
      await this.arrangeGroup(record.windowId, groupId);
    }
    this.logger.info("undo.close_done", "Closed group tabs restored", {
      windowId: record.windowId,
      restored: created.length,
    });
    this.notify();
    return created.length;
  }

  private async undoDelete(record: Extract<UndoRecord, { kind: "delete" }>): Promise<number> {
    const now = this.now();
    let restored = 0;
    const liveByWindow = new Map<WindowId, Map<TabId, TabSnapshot>>();
    for (const entry of record.entries) {
      if (!liveByWindow.has(entry.windowId)) {
        liveByWindow.set(
          entry.windowId,
          new Map(this.tabPort.listTabs(entry.windowId).map((tab) => [tab.tabId, tab])),
        );
      }
    }
    this.stateStore.mutate((draft) => {
      if (!draft.core.groups[record.group.id]) {
        draft.core.groups[record.group.id] = { ...record.group, updatedAt: now };
        normalizeGroupOrders(draft.core.groups);
      }
      for (const entry of record.entries) {
        if (!draft.core.groups[entry.groupId]) {
          continue;
        }
        const tab = liveByWindow.get(entry.windowId)?.get(entry.tabId);
        if (!tab || tab.pinned) {
          continue;
        }
        const byTab = draft.core.bindings[entry.windowId] ?? {};
        if (byTab[entry.tabId]) {
          continue;
        }
        byTab[entry.tabId] = {
          windowId: entry.windowId,
          tabId: entry.tabId,
          groupId: entry.groupId,
          order: entry.order,
          descriptor: descriptorFromTab(tab),
          boundAt: entry.boundAt,
        };
        draft.core.bindings[entry.windowId] = byTab;
        normalizeBindingOrders(byTab, entry.groupId);
        restored += 1;
      }
    });
    const group = this.getGroup(record.group.id);
    if (group) {
      await this.events.emit("group:created", { group, restored: true });
    }
    for (const [windowId, byTab] of Object.entries(this.stateStore.peek().core.bindings)) {
      for (const binding of Object.values(byTab)) {
        if (binding.groupId === record.group.id && !binding.orphaned) {
          this.tabPort.setGroupHint(windowId, binding.tabId, {
            groupId: binding.groupId,
            order: binding.order,
            v: 1,
          });
        }
      }
    }
    this.logger.info("undo.delete_done", "Deleted group restored", {
      groupId: record.group.id,
      restored,
    });
    this.notify();
    return restored;
  }

  private liveGroupBindings(windowId: WindowId, groupId: GroupId): TabBinding[] {
    const live = new Set(this.tabPort.listTabs(windowId).map((tab) => tab.tabId));
    return Object.values(this.stateStore.peek().core.bindings[windowId] ?? {})
      .filter(
        (binding) =>
          binding.groupId === groupId && !binding.orphaned && live.has(binding.tabId),
      )
      .sort((a, b) => a.order - b.order || a.boundAt - b.boundAt)
      .map((binding) => clone(binding));
  }

  private async arrangeGroup(windowId: WindowId, groupId: GroupId): Promise<void> {
    let live = this.tabPort.listTabs(windowId);
    const liveIds = new Set(live.map((tab) => tab.tabId));
    const members = Object.values(this.stateStore.peek().core.bindings[windowId] ?? {})
      .filter(
        (binding) =>
          binding.groupId === groupId && !binding.orphaned && liveIds.has(binding.tabId),
      )
      .sort((a, b) => a.order - b.order || a.boundAt - b.boundAt);
    if (!members.length) {
      return;
    }
    const currentIndices = members.map((binding) =>
      live.findIndex((tab) => tab.tabId === binding.tabId),
    );
    const first = Math.min(...currentIndices.filter((index) => index > 0));
    if (!Number.isFinite(first)) {
      return;
    }
    for (let offset = 0; offset < members.length; offset += 1) {
      const desired = first + offset;
      const member = members[offset];
      if (!member) {
        continue;
      }
      const currentIndex = live.findIndex((tab) => tab.tabId === member.tabId);
      if (currentIndex === desired || currentIndex <= 0) {
        continue;
      }
      await this.tabPort.moveToIndex(windowId, member.tabId, desired);
      live = this.tabPort.listTabs(windowId);
    }
  }

  private findTabWindow(tabId: TabId): WindowRef | undefined {
    for (const ref of this.tabPort.listWindows()) {
      if (this.tabPort.listTabs(ref.windowId).some((tab) => tab.tabId === tabId)) {
        return ref;
      }
    }
    return undefined;
  }

  private scheduleSync(): void {
    if (this.disposed) {
      return;
    }
    if (this.syncTimer !== undefined) {
      clearTimeout(this.syncTimer);
    }
    this.syncTimer = setTimeout(() => {
      this.syncTimer = undefined;
      try {
        this.syncLiveTabs();
      } catch (error) {
        this.logger.error("sync.failed", String(error));
      }
    }, 60);
  }

  private pushUndo(record: UndoRecord): void {
    this.undoStack.push(record);
    if (this.undoStack.length > 20) {
      this.undoStack.shift();
    }
  }

  private notify(): void {
    if (this.disposed) {
      return;
    }
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        this.logger.error("listener.failed", String(error));
      }
    }
  }
}
