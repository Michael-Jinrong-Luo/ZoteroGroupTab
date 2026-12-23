import type { CommandResult, L10n } from "../../kernel/contracts";
import type { ScopedLogger } from "../../kernel/logger";
import type { Registry } from "../../kernel/registry";
import type { ServiceContainer } from "../../kernel/services";
import type { StateStore } from "../../kernel/state-store";
import type { GroupsService } from "../../features/groups-core/types";
import type { SelectionService } from "../../core/selection";
import {
  GROUP_COLORS,
  GROUP_COLOR_HEX,
  isGroupColor,
  type Group,
  type GroupView,
  type TabBinding,
  type TabSnapshot,
  type WindowSnapshot,
} from "../../core/domain/types";
import { BRAND_ICON_DATA_URL } from "../brand";
import { createIcon } from "../icons";
import { renderSlot, type RenderedSlot } from "../slots";
import { observeSpaceKey, type SpaceKeyState } from "../space-key-state";

export interface GroupPanelDeps {
  win: Window;
  windowId: string;
  l10n: L10n;
  registry: Registry;
  logger: ScopedLogger;
  services: ServiceContainer;
  stateStore: StateStore;
  groups: GroupsService;
  selection?: SelectionService;
  iconUrl: string;
  execute(commandId: string, args?: unknown): Promise<CommandResult>;
  openMenu(x: number, y: number, context: Record<string, unknown>): void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function contrastColor(hex: string): string {
  const value = hex.replace("#", "");
  if (value.length !== 6) {
    return "#ffffff";
  }
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? "#111827" : "#ffffff";
}

interface DragState {
  tabIds: string[];
  leadTabId: string;
  fromGroupId: string | null;
}

/**
 * Sidebar panel styled like a vertical tab bar: collapsible group sections,
 * multi-select action bar, drag-and-drop ordering / grouping and hover
 * preview support. All mutations go through the command bus. Configuration
 * lives in Zotero Settings; feature surfaces live in the tools hub.
 */
export class GroupPanel {
  private readonly deps: GroupPanelDeps;
  private readonly doc: Document;
  private readonly spaceKey: SpaceKeyState;
  private readonly root: HTMLElement;
  private readonly headerEl: HTMLElement;
  private readonly searchRow: HTMLElement;
  private readonly searchInput: HTMLInputElement;
  private readonly searchClear: HTMLButtonElement;
  private readonly selBar: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly footerEl: HTMLElement;
  private readonly resizeHandle: HTMLElement;
  private readonly launcher: HTMLButtonElement;
  private snapshot: WindowSnapshot | null = null;
  private query = "";
  private editingGroupId: string | null = null;
  private colorPickerGroupId: string | null = null;
  private selPopoverOpen = false;
  private sidebarAnchor: string | null = null;
  private readonly localCollapsedGroups = new Set<string>();
  private readonly sectionCollapsed = new Set<string>(["pinned"]);
  private dragState: DragState | null = null;
  private structureSignature = "";
  private selectionSignature = "";
  private globalSlots: RenderedSlot[] = [];
  private groupSlots: RenderedSlot[] = [];
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private lastToast = "";
  private launcherDragging = false;
  private suppressLauncherClick = false;
  private abortLauncherDrag: (() => void) | undefined;

  constructor(deps: GroupPanelDeps) {
    this.deps = deps;
    this.doc = deps.win.document;
    this.spaceKey = observeSpaceKey(deps.win);
    this.root = this.doc.createElement("div");
    this.root.id = "grouptab-panel";
    this.root.className = "gt-panel";
    this.root.setAttribute("data-gt-owner", "grouptab");

    this.headerEl = el(this.doc, "div", "gt-panel-header");
    this.searchRow = el(this.doc, "div", "gt-search-row");
    const searchIcon = el(this.doc, "span", "gt-search-icon");
    searchIcon.appendChild(createIcon(this.doc, "search", 14));
    this.searchInput = this.doc.createElement("input");
    this.searchInput.type = "search";
    this.searchInput.className = "gt-search";
    this.searchInput.placeholder = deps.l10n.t("grouptab-panel-search");
    this.searchInput.spellcheck = false;
    this.searchInput.addEventListener("input", () => {
      this.query = this.searchInput.value;
      this.updateSearchClear();
      this.applyFilter();
    });
    this.searchInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        this.searchInput.value = "";
        this.query = "";
        this.updateSearchClear();
        this.applyFilter();
      }
    });
    this.searchClear = this.doc.createElement("button");
    this.searchClear.type = "button";
    this.searchClear.className = "gt-search-clear";
    this.searchClear.title = deps.l10n.t("grouptab-sidebar-clear-search");
    this.searchClear.setAttribute("aria-label", deps.l10n.t("grouptab-sidebar-clear-search"));
    this.searchClear.appendChild(createIcon(this.doc, "x", 12));
    this.searchClear.hidden = true;
    this.searchClear.addEventListener("click", () => {
      this.searchInput.value = "";
      this.query = "";
      this.updateSearchClear();
      this.applyFilter();
      this.searchInput.focus();
    });
    this.searchRow.appendChild(searchIcon);
    this.searchRow.appendChild(this.searchInput);
    this.searchRow.appendChild(this.searchClear);

    this.selBar = el(this.doc, "div", "gt-sel-bar");
    this.selBar.hidden = true;
    this.bodyEl = el(this.doc, "div", "gt-panel-body");
    this.footerEl = el(this.doc, "div", "gt-panel-footer");
    this.resizeHandle = el(this.doc, "div", "gt-panel-resize");

    this.root.appendChild(this.headerEl);
    this.root.appendChild(this.searchRow);
    this.root.appendChild(this.selBar);
    this.root.appendChild(this.bodyEl);
    this.root.appendChild(this.footerEl);
    this.root.appendChild(this.resizeHandle);

    const browser = this.doc.getElementById("browser") ?? this.doc.documentElement;
    browser.appendChild(this.root);

    this.launcher = this.doc.createElement("button");
    this.launcher.id = "grouptab-launcher";
    this.launcher.type = "button";
    this.launcher.setAttribute("data-gt-owner", "grouptab");
    const img = this.doc.createElement("img");
    img.src = BRAND_ICON_DATA_URL;
    img.alt = "";
    this.launcher.appendChild(img);
    this.launcher.appendChild(el(this.doc, "span", "", deps.l10n.t("grouptab-panel-show")));
    this.launcher.addEventListener("click", () => {
      if (this.suppressLauncherClick) {
        this.suppressLauncherClick = false;
        return;
      }
      void this.exec("ui.togglePanel", { open: true });
    });
    this.bindLauncherDrag();
    this.doc.documentElement.appendChild(this.launcher);

    this.resizeHandle.addEventListener("mousedown", (event) => this.beginResize(event as MouseEvent));
    this.applyChromeState();
  }

  update(snapshot: WindowSnapshot, force = false): void {
    this.snapshot = snapshot;
    this.applyChromeState();
    const active = this.doc.activeElement as HTMLElement | null;
    const activeTag = active?.tagName?.toLowerCase();
    const isEditing =
      active &&
      this.root.contains(active) &&
      (activeTag === "input" || activeTag === "textarea" || activeTag === "select");
    if (isEditing && !force) {
      return;
    }
    const structure = this.computeStructureSignature(snapshot);
    const selection = this.computeSelectionSignature(snapshot);
    if (!force && structure === this.structureSignature) {
      if (selection !== this.selectionSignature) {
        this.selectionSignature = selection;
        this.updateSelectionInPlace(snapshot);
      }
      return;
    }
    this.structureSignature = structure;
    this.selectionSignature = selection;
    this.render();
  }

  showToast(message: string, level: "info" | "warn" | "error" = "info"): void {
    if (message === this.lastToast && this.toastTimer !== undefined) {
      return;
    }
    this.lastToast = message;
    let toast = this.doc.getElementById("grouptab-toast");
    if (!toast) {
      toast = this.doc.createElement("div");
      toast.id = "grouptab-toast";
      toast.setAttribute("data-gt-owner", "grouptab");
      this.doc.documentElement.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.toggle("gt-toast-error", level === "error");
    toast.classList.toggle("gt-toast-warn", level === "warn");
    toast.classList.add("gt-show");
    if (this.toastTimer !== undefined) {
      clearTimeout(this.toastTimer);
    }
    this.toastTimer = setTimeout(() => {
      this.toastTimer = undefined;
      this.lastToast = "";
      toast?.classList.remove("gt-show");
    }, 3200);
  }

  refreshSlots(): void {
    this.forceRender();
  }

  dispose(): void {
    this.spaceKey.dispose();
    if (this.toastTimer !== undefined) {
      clearTimeout(this.toastTimer);
    }
    this.abortLauncherDrag?.();
    this.abortLauncherDrag = undefined;
    this.disposeSlots();
    try {
      this.root.remove();
      this.launcher.remove();
      this.doc.getElementById("grouptab-toast")?.remove();
      this.doc.documentElement.removeAttribute("data-gt-dock");
    } catch {
      // Ignore.
    }
  }

  // ---------------------------------------------------------------- render

  private forceRender(): void {
    this.structureSignature = "";
    this.selectionSignature = "";
    if (this.snapshot) {
      this.render();
    }
  }

  private render(): void {
    const snapshot = this.snapshot;
    if (!snapshot) {
      return;
    }
    this.disposeSlots();
    const scrollTop = this.bodyEl.scrollTop;
    this.renderHeader(snapshot);
    this.renderBody(snapshot);
    this.renderFooter(snapshot);
    this.renderSelectionBar(snapshot);
    this.bodyEl.scrollTop = scrollTop;
    this.applyFilter();
  }

  private renderHeader(snapshot: WindowSnapshot): void {
    const { l10n } = this.deps;
    this.headerEl.replaceChildren();
    const brand = el(this.doc, "div", "gt-brand");
    const img = this.doc.createElement("img");
    img.src = BRAND_ICON_DATA_URL;
    img.alt = "";
    brand.appendChild(img);
    brand.appendChild(el(this.doc, "span", "gt-brand-name", l10n.t("grouptab-panel-title")));
    this.headerEl.appendChild(brand);

    const actions = el(this.doc, "div", "gt-header-actions");
    actions.appendChild(
      this.iconButton("plus", l10n.t("grouptab-panel-new-group"), async () => {
        const result = await this.exec("group.create", {});
        const group = result.value as { id?: string } | undefined;
        if (result.ok && group?.id) {
          this.editingGroupId = group.id;
          this.colorPickerGroupId = null;
          this.forceRender();
          const input = this.root.querySelector(".gt-rename-input") as HTMLInputElement | null;
          input?.focus();
          input?.select();
        }
      }, "gt-new-group"),
    );
    const undoBtn = this.iconButton(
      "undo",
      l10n.t("grouptab-group-undo"),
      async () => {
        const result = await this.exec("group.undo", {});
        if (!result.ok) {
          return;
        }
        const value = result.value as { kind?: string; restored?: number } | undefined;
        if (!value || value.kind === "none") {
          this.showToast(l10n.t("grouptab-notify-undo-nothing"));
        } else if ((value.restored ?? 0) > 0) {
          this.showToast(l10n.t("grouptab-notify-undo-done", { count: value.restored ?? 0 }));
        } else {
          this.showToast(l10n.t("grouptab-notify-undo-failed"), "warn");
        }
        this.forceRender();
      },
      "gt-undo-btn",
    );
    undoBtn.disabled = this.deps.groups.getUndoCount() === 0;
    actions.appendChild(undoBtn);
    actions.appendChild(
      this.iconButton(
        "grid",
        l10n.t("grouptab-sidebar-tools"),
        () => {
          this.openHub();
        },
        "gt-hub-btn",
      ),
    );
    actions.appendChild(
      this.iconButton(
        "panel-right",
        l10n.t("grouptab-panel-hide"),
        async () => {
          await this.exec("ui.togglePanel", { open: false });
        },
        "gt-hide-panel",
      ),
    );
    this.headerEl.appendChild(actions);
    void snapshot;
  }

  private renderBody(snapshot: WindowSnapshot): void {
    const doc = this.doc;
    const fragment = doc.createDocumentFragment();
    this.bodyEl.replaceChildren();

    if (!snapshot.groups.length) {
      fragment.appendChild(this.buildEmptyState());
    }
    for (const view of snapshot.groups) {
      fragment.appendChild(this.buildGroupCard(view, snapshot));
    }
    if (snapshot.ungrouped.length) {
      fragment.appendChild(this.buildUngroupedSection(snapshot));
    }
    if (snapshot.pinned.length) {
      fragment.appendChild(this.buildPinnedSection(snapshot));
    }
    const searchEmpty = el(
      doc,
      "div",
      "gt-search-empty",
      this.deps.l10n.t("grouptab-sidebar-search-empty"),
    );
    searchEmpty.hidden = true;
    fragment.appendChild(searchEmpty);
    this.bodyEl.appendChild(fragment);
  }

  private buildEmptyState(): HTMLElement {
    const doc = this.doc;
    const l10n = this.deps.l10n;
    const box = el(doc, "div", "gt-sidebar-empty");
    const iconWrap = el(doc, "div", "gt-sidebar-empty-icon");
    iconWrap.appendChild(createIcon(doc, "layers", 26));
    box.appendChild(iconWrap);
    box.appendChild(el(doc, "div", "gt-sidebar-empty-title", l10n.t("grouptab-sidebar-empty-title")));
    box.appendChild(el(doc, "div", "gt-sidebar-empty-desc", l10n.t("grouptab-sidebar-empty-desc")));
    const button = el(doc, "button", "gt-btn gt-primary gt-sidebar-empty-cta", l10n.t("grouptab-panel-new-group"));
    button.type = "button";
    button.addEventListener("click", () => {
      void this.exec("group.create", { bindActive: false });
    });
    box.appendChild(button);
    return box;
  }

  private isGroupCollapsed(group: Group): boolean {
    if (this.commandAvailable("group.toggleCollapse")) {
      return Boolean(group.collapsed);
    }
    return this.localCollapsedGroups.has(group.id);
  }

  private buildGroupCard(view: GroupView, snapshot: WindowSnapshot): HTMLElement {
    const { l10n, registry, logger } = this.deps;
    const doc = this.doc;
    const group = view.group;
    const hex = GROUP_COLOR_HEX[group.color] ?? "#3b73d9";
    const collapsed = this.isGroupCollapsed(group);
    const card = el(doc, "section", `gt-group${collapsed ? " gt-collapsed" : ""}`);
    card.setAttribute("data-group-id", group.id);
    card.setAttribute("data-group-name", group.name);
    card.style.setProperty("--gt-group-color", hex);
    card.style.setProperty("--gt-group-fg", contrastColor(hex));

    const header = el(doc, "header", "gt-group-header");
    const chevron = this.iconButton(
      collapsed ? "chevron-right" : "chevron-down",
      l10n.t(collapsed ? "grouptab-sidebar-expand-group" : "grouptab-sidebar-collapse-group"),
      async (event) => {
        event.stopPropagation();
        await this.toggleGroupCollapse(group);
      },
      "gt-group-chevron",
    );
    header.appendChild(chevron);

    const dot = doc.createElement("button");
    dot.type = "button";
    dot.className = "gt-group-dot";
    dot.title = l10n.t("grouptab-group-color");
    dot.setAttribute("aria-label", l10n.t("grouptab-group-color"));
    dot.addEventListener("click", (event) => {
      event.stopPropagation();
      this.colorPickerGroupId = this.colorPickerGroupId === group.id ? null : group.id;
      this.editingGroupId = null;
      this.forceRender();
    });
    header.appendChild(dot);

    if (this.editingGroupId === group.id) {
      const input = doc.createElement("input");
      input.type = "text";
      input.className = "gt-rename-input";
      input.value = group.name;
      input.maxLength = 120;
      const commit = async (cancel = false) => {
        if (this.editingGroupId !== group.id) {
          return;
        }
        const value = input.value.trim();
        this.editingGroupId = null;
        if (cancel || !value || value === group.name) {
          this.forceRender();
          return;
        }
        await this.exec("group.rename", { groupId: group.id, name: value });
        this.forceRender();
      };
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          void commit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          void commit(true);
        }
      });
      input.addEventListener("blur", () => void commit());
      input.addEventListener("click", (event) => event.stopPropagation());
      header.appendChild(input);
    } else {
      const name = el(doc, "span", "gt-group-name", group.name);
      name.title = `${l10n.t("grouptab-group-rename")}: ${group.name}`;
      name.addEventListener("click", (event) => {
        event.stopPropagation();
        // Chrome-style: clicking the group title collapses / expands it.
        void this.toggleGroupCollapse(group);
      });
      name.addEventListener("dblclick", (event) => {
        event.stopPropagation();
        this.editingGroupId = group.id;
        this.colorPickerGroupId = null;
        this.forceRender();
        const input = this.root.querySelector(".gt-rename-input") as HTMLInputElement | null;
        input?.focus();
        input?.select();
      });
      header.appendChild(name);
    }

    header.appendChild(el(doc, "span", "gt-group-count", String(view.memberCount)));

    const headerSlot = renderSlot(
      doc,
      "panel.group.header",
      {
        windowId: this.deps.windowId,
        group,
        members: view.members,
        l10n,
        execute: (id: string, args?: Record<string, unknown>) =>
          this.exec(id, { groupId: group.id, ...(args ?? {}) }),
      },
      registry,
      logger,
    );
    if (headerSlot.container.childNodes.length) {
      headerSlot.container.classList.add("gt-group-header-slot");
      header.appendChild(headerSlot.container);
      this.groupSlots.push(headerSlot);
    } else {
      headerSlot.dispose();
    }

    const moreBtn = this.iconButton(
      "more",
      l10n.t("grouptab-menu-group-actions"),
      (event) => {
        event.stopPropagation();
        const rect = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect();
        this.deps.openMenu(
          rect ? rect.left : event.clientX,
          rect ? rect.bottom + 2 : event.clientY,
          {
            windowId: this.deps.windowId,
            groupId: group.id,
            group,
            members: view.members,
          },
        );
      },
      "gt-group-more",
    );
    header.appendChild(moreBtn);

    header.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("button, input, .gt-group-name, .gt-group-dot, .gt-group-header-slot")) {
        return;
      }
      // Whole header row is a collapse target, like Chrome's tab-group pill.
      void this.toggleGroupCollapse(group);
    });
    header.addEventListener("contextmenu", (event) => {
      if ((event.target as HTMLElement | null)?.closest("input, button")) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.deps.openMenu(event.clientX, event.clientY, {
        windowId: this.deps.windowId,
        groupId: group.id,
        group,
        members: view.members,
      });
    });
    card.appendChild(header);

    if (this.colorPickerGroupId === group.id) {
      const row = el(doc, "div", "gt-color-row");
      for (const color of GROUP_COLORS) {
        const swatch = doc.createElement("button");
        swatch.type = "button";
        swatch.className = `gt-swatch${color === group.color ? " gt-selected" : ""}`;
        swatch.style.background = GROUP_COLOR_HEX[color];
        swatch.title = l10n.t(`grouptab-color-${color}`);
        swatch.setAttribute("aria-label", l10n.t(`grouptab-color-${color}`));
        swatch.addEventListener("click", async (event) => {
          event.stopPropagation();
          this.colorPickerGroupId = null;
          await this.exec("group.setColor", { groupId: group.id, color });
          this.forceRender();
        });
        row.appendChild(swatch);
      }
      card.appendChild(row);
    }

    if (collapsed && view.memberCount > 0) {
      // Plain text hint (no second chevron): the header chevron is the only
      // expand/collapse arrow. Clicking the hint still expands the group.
      const hint = el(doc, "button", "gt-collapsed-hint");
      hint.type = "button";
      hint.title = l10n.t("grouptab-sidebar-expand-group");
      hint.setAttribute("data-gt-collapsed-hint", group.id);
      hint.appendChild(
        el(
          doc,
          "span",
          "",
          l10n.t("grouptab-sidebar-collapsed-hint", { count: view.memberCount }),
        ),
      );
      hint.addEventListener("click", (event) => {
        event.stopPropagation();
        void this.toggleGroupCollapse(group);
      });
      card.appendChild(hint);
    }

    const members = el(doc, "div", "gt-members");
    members.hidden = collapsed;
    if (!view.members.length) {
      members.appendChild(
        el(doc, "div", "gt-group-empty", l10n.t("grouptab-panel-empty-group")),
      );
    } else {
      for (const binding of view.members) {
        const live = snapshot.liveTabs.find((item) => item.tabId === binding.tabId);
        const tab: TabSnapshot = {
          tabId: binding.tabId,
          kind: binding.descriptor.kind,
          rawType: binding.descriptor.kind,
          ...(binding.descriptor.itemID !== undefined
            ? { itemID: binding.descriptor.itemID }
            : {}),
          title: binding.descriptor.title,
          pinned: false,
          selected: Boolean(live?.selected),
          hint: null,
          index: live?.index ?? 0,
        };
        members.appendChild(this.buildTabItem(tab, group.id, true));
      }
    }
    card.appendChild(members);

    const groupSlot = renderSlot(
      doc,
      "panel.group.sections",
      {
        windowId: this.deps.windowId,
        group,
        members: view.members,
        l10n,
        execute: (id: string, args?: Record<string, unknown>) =>
          this.exec(id, { groupId: group.id, ...(args ?? {}) }),
      },
      registry,
      logger,
    );
    if (groupSlot.container.childNodes.length) {
      groupSlot.container.classList.add("gt-group-slot");
      card.appendChild(groupSlot.container);
      this.groupSlots.push(groupSlot);
    } else {
      groupSlot.dispose();
    }

    // Drop target for tabs dragged from other groups or the ungrouped list.
    card.addEventListener("dragover", (event) => {
      if (!this.dragState) {
        return;
      }
      if ((event.target as HTMLElement | null)?.closest(".gt-tab-item")) {
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "move";
      }
      card.classList.add("gt-drop-target");
    });
    card.addEventListener("dragleave", (event) => {
      if (!card.contains(event.relatedTarget as Node | null)) {
        card.classList.remove("gt-drop-target");
      }
    });
    card.addEventListener("drop", (event) => {
      const state = this.dragState;
      if (!state) {
        return;
      }
      if ((event.target as HTMLElement | null)?.closest(".gt-tab-item")) {
        return;
      }
      event.preventDefault();
      this.clearDrag();
      this.dragState = null;
      const tabIds = state.tabIds.filter((id) => {
        const binding = snapshot.bindings.find((item) => item.tabId === id && !item.orphaned);
        return binding?.groupId !== group.id;
      });
      if (!tabIds.length) {
        return;
      }
      void this.moveTabsToGroup(tabIds, group.id);
    });
    return card;
  }

  private buildUngroupedSection(snapshot: WindowSnapshot): HTMLElement {
    return this.buildSection({
      key: "ungrouped",
      title: this.deps.l10n.t("grouptab-panel-ungrouped"),
      count: snapshot.ungrouped.length,
      rows: () => snapshot.ungrouped.map((tab) => this.buildTabItem(tab, null, true)),
      dropMode: "ungroup",
      extraClass: "gt-ungrouped-section",
    });
  }

  private buildPinnedSection(snapshot: WindowSnapshot): HTMLElement {
    return this.buildSection({
      key: "pinned",
      title: this.deps.l10n.t("grouptab-panel-pinned"),
      count: snapshot.pinned.length,
      rows: () => snapshot.pinned.map((tab) => this.buildTabItem(tab, null, false)),
      dropMode: null,
      extraClass: "gt-pinned-section",
    });
  }

  private buildSection(opts: {
    key: string;
    title: string;
    count: number;
    rows: () => HTMLElement[];
    dropMode: "ungroup" | null;
    extraClass: string;
  }): HTMLElement {
    const doc = this.doc;
    const collapsed = this.sectionCollapsed.has(opts.key);
    const section = el(doc, "section", `gt-section ${opts.extraClass}${collapsed ? " gt-section-collapsed" : ""}`);
    section.setAttribute("data-gt-section", opts.key);
    if (opts.dropMode === "ungroup") {
      section.setAttribute("data-gt-drop-ungroup", "true");
    }
    const head = el(doc, "button", "gt-section-head");
    head.type = "button";
    head.appendChild(createIcon(doc, collapsed ? "chevron-right" : "chevron-down", 12));
    head.appendChild(el(doc, "span", "gt-section-name", opts.title));
    head.appendChild(el(doc, "span", "gt-section-count", String(opts.count)));
    head.addEventListener("click", () => {
      if (this.sectionCollapsed.has(opts.key)) {
        this.sectionCollapsed.delete(opts.key);
      } else {
        this.sectionCollapsed.add(opts.key);
      }
      this.forceRender();
    });
    section.appendChild(head);
    const body = el(doc, "div", "gt-section-body");
    body.hidden = collapsed;
    for (const row of opts.rows()) {
      body.appendChild(row);
    }
    if (!opts.count) {
      body.appendChild(
        el(
          doc,
          "div",
          "gt-empty",
          opts.key === "ungrouped"
            ? this.deps.l10n.t("grouptab-panel-no-ungrouped")
            : this.deps.l10n.t("grouptab-panel-no-groups"),
        ),
      );
    }
    section.appendChild(body);

    if (opts.dropMode === "ungroup") {
      section.addEventListener("dragover", (event) => {
        if (!this.dragState) {
          return;
        }
        if ((event.target as HTMLElement | null)?.closest(".gt-tab-item")) {
          return;
        }
        event.preventDefault();
        section.classList.add("gt-drop-target");
      });
      section.addEventListener("dragleave", (event) => {
        if (!section.contains(event.relatedTarget as Node | null)) {
          section.classList.remove("gt-drop-target");
        }
      });
      section.addEventListener("drop", (event) => {
        const state = this.dragState;
        if (!state) {
          return;
        }
        if ((event.target as HTMLElement | null)?.closest(".gt-tab-item")) {
          return;
        }
        event.preventDefault();
        this.clearDrag();
        this.dragState = null;
        const bound = state.tabIds.filter((id) =>
          Boolean(this.snapshot?.bindings.find((item) => item.tabId === id && !item.orphaned)),
        );
        if (bound.length) {
          void this.unbindTabs(bound);
        }
      });
    }
    return section;
  }

  private buildTabItem(tab: TabSnapshot, boundGroupId: string | null, draggable: boolean): HTMLElement {
    const { l10n } = this.deps;
    const doc = this.doc;
    const selectedIds = new Set(this.selectedIds());
    const row = el(
      doc,
      "div",
      `gt-tab-item gt-tab-row${tab.selected ? " gt-selected" : ""}${
        selectedIds.has(tab.tabId) ? " gt-multi" : ""
      }`,
    );
    row.setAttribute("data-tab-id", tab.tabId);
    if (boundGroupId) {
      row.setAttribute("data-group-id", boundGroupId);
    }
    const titleText = tab.title || l10n.t("grouptab-tab-untitled");
    const kindIcon = el(doc, "span", `gt-tab-kind gt-kind-${tab.kind}`);
    kindIcon.appendChild(
      createIcon(doc, tab.kind === "reader" ? "file-text" : tab.kind === "note" ? "note" : "library", 14),
    );
    row.appendChild(kindIcon);
    const title = el(doc, "span", "gt-tab-title", titleText);
    row.appendChild(title);

    if (tab.itemID !== undefined) {
      const reading = this.deps.services.tryGet<{
        get?(itemID: number): string | undefined;
      }>("readingQueue");
      let status: string | undefined;
      try {
        status = reading?.get?.(tab.itemID);
      } catch {
        status = undefined;
      }
      if (status) {
        const dot = el(doc, "span", `gt-tab-reading-dot gt-reading-status-${status}`);
        dot.title = l10n.t("grouptab-preview-reading", {
          status: l10n.t(`grouptab-reading-${status}`),
        });
        row.appendChild(dot);
      }
    }

    const actions = el(doc, "span", "gt-tab-actions");
    if (boundGroupId) {
      const unbind = this.iconButton(
        "minus",
        l10n.t("grouptab-tab-remove"),
        async (event) => {
          event.stopPropagation();
          await this.exec("group.unbindTab", { tabId: tab.tabId });
        },
        "gt-unbind-tab",
      );
      actions.appendChild(unbind);
    }
    if (!tab.pinned) {
      const close = this.iconButton(
        "x",
        l10n.t("grouptab-tab-close"),
        async (event) => {
          event.stopPropagation();
          await this.exec("tab.close", { tabId: tab.tabId });
        },
        "gt-close-tab",
      );
      actions.appendChild(close);
    }
    row.appendChild(actions);

    if (draggable && !tab.pinned) {
      row.setAttribute("draggable", "true");
      row.addEventListener("dragstart", (event) => {
        const selected = this.selectedIds();
        const tabIds =
          selected.includes(tab.tabId) && selected.length > 1 ? selected : [tab.tabId];
        this.dragState = { tabIds, leadTabId: tab.tabId, fromGroupId: boundGroupId };
        for (const node of Array.from(
          this.root.querySelectorAll(".gt-tab-item[data-tab-id]"),
        )) {
          const id = node.getAttribute("data-tab-id");
          if (id && tabIds.includes(id)) {
            node.classList.add("gt-dragging");
          }
        }
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", tabIds.join(","));
        }
      });
      row.addEventListener("dragend", () => {
        this.clearDrag();
        this.dragState = null;
      });
      row.addEventListener("dragover", (event) => {
        if (!this.dragState) {
          return;
        }
        if (this.dragState.leadTabId === tab.tabId && this.dragState.tabIds.length === 1) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = "move";
        }
        const rect = row.getBoundingClientRect();
        const before = event.clientY < rect.top + rect.height / 2;
        row.classList.toggle("gt-drop-before", before);
        row.classList.toggle("gt-drop-after", !before);
      });
      row.addEventListener("dragleave", (event) => {
        if (!row.contains(event.relatedTarget as Node | null)) {
          row.classList.remove("gt-drop-before", "gt-drop-after");
        }
      });
      row.addEventListener("drop", (event) => {
        const state = this.dragState;
        if (!state) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const rect = row.getBoundingClientRect();
        const before = event.clientY < rect.top + rect.height / 2;
        this.clearDrag();
        this.dragState = null;
        const targetGroupId = boundGroupId;
        if (targetGroupId === null) {
          if (state.fromGroupId !== null) {
            const bound = state.tabIds.filter((id) =>
              Boolean(this.snapshot?.bindings.find((item) => item.tabId === id && !item.orphaned)),
            );
            if (bound.length) {
              void this.unbindTabs(bound);
            }
          }
          return;
        }
        if (
          state.tabIds.length === 1 &&
          state.fromGroupId === targetGroupId
        ) {
          const view = this.snapshot?.groups.find((item) => item.group.id === targetGroupId);
          if (view) {
            const ids = view.members.map((member) => member.tabId);
            const dragId = state.tabIds[0]!;
            const rest = ids.filter((id) => id !== dragId);
            let index = rest.indexOf(tab.tabId);
            if (index < 0) {
              index = rest.length;
            } else if (!before) {
              index += 1;
            }
            rest.splice(index, 0, dragId);
            void this.exec("group.reorderGroupMembers", {
              groupId: targetGroupId,
              orderedTabIds: rest,
            });
          }
          return;
        }
        const ids = state.tabIds.filter((id) => {
          const binding = this.snapshot?.bindings.find((item) => item.tabId === id && !item.orphaned);
          return binding?.groupId !== targetGroupId;
        });
        if (ids.length) {
          void this.moveTabsToGroup(ids, targetGroupId);
        }
      });
    }

    row.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        this.sidebarAnchor = tab.tabId;
        this.deps.selection?.toggle(this.deps.windowId, tab.tabId);
        return;
      }
      if (event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        this.selectSidebarRange(tab.tabId);
        return;
      }
      this.sidebarAnchor = tab.tabId;
      if (this.deps.selection?.get(this.deps.windowId).length) {
        this.deps.selection.clear(this.deps.windowId);
      }
      void this.exec("tab.select", { tabId: tab.tabId });
    });
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.deps.selection && !this.deps.selection.isSelected(this.deps.windowId, tab.tabId)) {
        this.deps.selection.clear(this.deps.windowId);
      }
      this.sidebarAnchor = tab.tabId;
      const binding: TabBinding | undefined = this.snapshot?.bindings.find(
        (item) => item.tabId === tab.tabId,
      );
      const selected = this.selectedIds();
      this.deps.openMenu(event.clientX, event.clientY, {
        windowId: this.deps.windowId,
        tabId: tab.tabId,
        tabIds: selected.includes(tab.tabId) && selected.length > 1 ? selected : [tab.tabId],
        tab,
        binding,
      });
    });
    return row;
  }

  private renderFooter(snapshot: WindowSnapshot): void {
    const { l10n } = this.deps;
    this.footerEl.replaceChildren();
    const degraded = this.deps.stateStore.isDegraded();
    const status = el(this.doc, "span", `gt-status${degraded ? " gt-status-degraded" : ""}`);
    status.appendChild(el(this.doc, "span", "gt-status-dot"));
    status.appendChild(
      el(
        this.doc,
        "span",
        "gt-status-text",
        degraded ? l10n.t("grouptab-status-degraded") : l10n.t("grouptab-status-saved"),
      ),
    );
    this.footerEl.appendChild(status);
    const actions = el(this.doc, "span", "gt-footer-actions");
    if (this.commandAvailable("palette.open")) {
      actions.appendChild(
        this.iconButton(
          "command",
          l10n.t("grouptab-sidebar-palette"),
          () => {
            void this.exec("palette.open", {});
          },
          "gt-palette-btn",
        ),
      );
    }
    actions.appendChild(
      this.iconButton(
        "settings",
        l10n.t("grouptab-sidebar-settings"),
        () => {
          void this.exec("ui.openSettings", {});
        },
        "gt-settings-btn",
      ),
    );
    this.footerEl.appendChild(actions);
    void snapshot;
  }

  private renderSelectionBar(snapshot: WindowSnapshot): void {
    const doc = this.doc;
    const l10n = this.deps.l10n;
    this.selBar.replaceChildren();
    const selected = this.selectedIds();
    if (!selected.length) {
      this.selBar.hidden = true;
      this.selPopoverOpen = false;
      return;
    }
    this.selBar.hidden = false;
    const info = el(doc, "div", "gt-sel-info");
    info.appendChild(el(doc, "span", "gt-sel-count", l10n.t("grouptab-selection-count", { count: selected.length })));
    const clear = this.iconButton(
      "x",
      l10n.t("grouptab-selection-clear"),
      () => {
        this.deps.selection?.clear(this.deps.windowId);
        this.selPopoverOpen = false;
      },
      "gt-sel-clear",
    );
    info.appendChild(clear);
    this.selBar.appendChild(info);

    const actions = el(doc, "div", "gt-sel-actions");
    const addBtn = el(doc, "button", "gt-btn gt-sel-btn gt-sel-add");
    addBtn.type = "button";
    addBtn.appendChild(el(doc, "span", "", l10n.t("grouptab-menu-add-to-group")));
    addBtn.appendChild(createIcon(doc, this.selPopoverOpen ? "chevron-down" : "chevron-right", 12));
    addBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      this.selPopoverOpen = !this.selPopoverOpen;
      this.renderSelectionBar(snapshot);
    });
    actions.appendChild(addBtn);

    const newBtn = el(doc, "button", "gt-btn gt-sel-btn gt-sel-new", l10n.t("grouptab-panel-new-group"));
    newBtn.type = "button";
    newBtn.addEventListener("click", () => {
      this.selPopoverOpen = false;
      void this.createGroupFromSelection(this.selectedIds());
    });
    actions.appendChild(newBtn);

    const removeBtn = el(doc, "button", "gt-btn gt-sel-btn gt-sel-remove", l10n.t("grouptab-selection-remove"));
    removeBtn.type = "button";
    removeBtn.addEventListener("click", () => {
      this.selPopoverOpen = false;
      void this.unbindTabs(this.selectedIds());
    });
    actions.appendChild(removeBtn);

    const closeBtn = el(doc, "button", "gt-btn gt-sel-btn gt-sel-close", l10n.t("grouptab-selection-close"));
    closeBtn.type = "button";
    closeBtn.addEventListener("click", () => {
      this.selPopoverOpen = false;
      const tabIds = this.selectedIds();
      void this.exec("tab.closeMany", { tabIds }).then(() => {
        this.deps.selection?.clear(this.deps.windowId);
      });
    });
    actions.appendChild(closeBtn);
    this.selBar.appendChild(actions);

    if (this.selPopoverOpen) {
      const popover = el(doc, "div", "gt-sel-popover");
      popover.setAttribute("role", "menu");
      if (!snapshot.groups.length) {
        popover.appendChild(
          el(doc, "div", "gt-sel-popover-empty", l10n.t("grouptab-menu-no-groups")),
        );
      }
      for (const view of snapshot.groups) {
        const group = view.group;
        const allCurrent = selected.every((tabId) => {
          const binding = snapshot.bindings.find((item) => item.tabId === tabId && !item.orphaned);
          return binding?.groupId === group.id;
        });
        const disabled = Boolean(group.locked) || allCurrent;
        const button = el(doc, "button", "gt-sel-group");
        button.type = "button";
        button.setAttribute("data-group-id", group.id);
        if (disabled) {
          button.disabled = true;
        }
        const dot = el(doc, "span", "gt-sel-group-dot");
        dot.style.background = GROUP_COLOR_HEX[group.color] ?? "#3b73d9";
        button.appendChild(dot);
        button.appendChild(el(doc, "span", "gt-sel-group-name", group.name));
        if (group.locked) {
          const lock = el(doc, "span", "gt-sel-group-hint");
          lock.appendChild(createIcon(doc, "lock", 11));
          button.appendChild(lock);
        } else if (allCurrent) {
          const check = el(doc, "span", "gt-sel-group-hint");
          check.appendChild(createIcon(doc, "check", 12));
          button.appendChild(check);
        }
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          if (disabled) {
            return;
          }
          this.selPopoverOpen = false;
          void this.moveTabsToGroup(this.selectedIds(), group.id);
        });
        popover.appendChild(button);
      }
      const newInPopover = el(doc, "button", "gt-sel-group gt-sel-group-new");
      newInPopover.type = "button";
      newInPopover.appendChild(createIcon(doc, "plus", 12));
      newInPopover.appendChild(el(doc, "span", "gt-sel-group-name", l10n.t("grouptab-menu-new-group-short")));
      newInPopover.addEventListener("click", (event) => {
        event.stopPropagation();
        this.selPopoverOpen = false;
        void this.createGroupFromSelection(this.selectedIds());
      });
      popover.appendChild(newInPopover);
      this.selBar.appendChild(popover);
    }
  }

  // ---------------------------------------------------------------- actions

  private async toggleGroupCollapse(group: Group): Promise<void> {
    // Always derive the next state from the live store, never from the
    // render-time snapshot: a click arriving before the async panel refresh
    // would otherwise send a stale/no-op toggle and feel like a dead click.
    const live = this.deps.groups.getGroup(group.id)?.collapsed ?? group.collapsed;
    if (this.commandAvailable("group.toggleCollapse")) {
      if (live && this.spaceKey.isHeld() && this.commandAvailable("group.expandSolo")) {
        // Space + click on a collapsed group expands only that group.
        await this.exec("group.expandSolo", { groupId: group.id });
        this.forceRender();
        return;
      }
      await this.exec("group.toggleCollapse", { groupId: group.id, collapsed: !live });
      this.forceRender();
      return;
    }
    if (live) {
      this.localCollapsedGroups.delete(group.id);
    } else {
      this.localCollapsedGroups.add(group.id);
    }
    this.forceRender();
  }

  private async moveTabsToGroup(tabIds: string[], groupId: string): Promise<void> {
    const ids = [...new Set(tabIds)];
    if (!ids.length) {
      return;
    }
    if (ids.length > 1) {
      await this.exec("group.bindTabs", { tabIds: ids, groupId });
      this.deps.selection?.clear(this.deps.windowId);
    } else {
      await this.exec("group.bindTab", { tabId: ids[0], groupId });
    }
    this.forceRender();
  }

  private async unbindTabs(tabIds: string[]): Promise<void> {
    const ids = [...new Set(tabIds)];
    if (!ids.length) {
      return;
    }
    await this.exec("group.unbindTabs", { tabIds: ids, reason: "sidebar" });
    this.deps.selection?.clear(this.deps.windowId);
    this.forceRender();
  }

  private async createGroupFromSelection(tabIds: string[]): Promise<void> {
    const ids = [...new Set(tabIds)];
    if (!ids.length) {
      return;
    }
    const result = await this.exec("group.create", { tabIds: ids, bindActive: false });
    if (result.ok) {
      this.deps.selection?.clear(this.deps.windowId);
    }
    this.forceRender();
  }

  private selectSidebarRange(targetId: string): void {
    const rows = Array.from(
      this.root.querySelectorAll(".gt-tab-item[data-tab-id]"),
    )
      .map((node) => node.getAttribute("data-tab-id"))
      .filter((id): id is string => Boolean(id));
    const targetIndex = rows.indexOf(targetId);
    if (targetIndex < 0) {
      return;
    }
    const anchorId =
      this.sidebarAnchor ?? this.snapshot?.selectedTabId ?? null;
    const anchorIndex = anchorId ? rows.indexOf(anchorId) : -1;
    if (anchorIndex < 0) {
      this.deps.selection?.set(this.deps.windowId, [targetId]);
      return;
    }
    const start = Math.min(anchorIndex, targetIndex);
    const end = Math.max(anchorIndex, targetIndex);
    this.deps.selection?.set(this.deps.windowId, rows.slice(start, end + 1));
  }

  private openHub(): void {
    void this.exec("ui.openHub", {});
  }

  // ---------------------------------------------------------------- helpers

  private selectedIds(): string[] {
    if (!this.deps.selection || !this.snapshot) {
      return [];
    }
    const live = new Map(this.snapshot.liveTabs.map((tab) => [tab.tabId, tab]));
    return this.deps.selection.get(this.deps.windowId).filter((tabId) => {
      const tab = live.get(tabId);
      return Boolean(tab && !tab.pinned);
    });
  }

  private commandAvailable(id: string): boolean {
    try {
      return this.deps.registry.has("commands", id);
    } catch {
      return false;
    }
  }

  private computeStructureSignature(snapshot: WindowSnapshot): string {
    return JSON.stringify({
      groups: snapshot.groups.map((view) => ({
        id: view.group.id,
        name: view.group.name,
        color: view.group.color,
        collapsed: this.isGroupCollapsed(view.group),
        locked: view.group.locked,
        members: view.members.map((member) => [
          member.tabId,
          member.order,
          member.descriptor.title,
          member.descriptor.kind,
        ]),
      })),
      ungrouped: snapshot.ungrouped.map((tab) => [tab.tabId, tab.title, tab.kind, tab.itemID ?? null]),
      pinned: snapshot.pinned.map((tab) => [tab.tabId, tab.title, tab.kind]),
      local: [...this.localCollapsedGroups].sort(),
      sections: [...this.sectionCollapsed].sort(),
      editing: this.editingGroupId,
      colorPicker: this.colorPickerGroupId,
      undo: this.deps.groups.getUndoCount(),
      degraded: this.deps.stateStore.isDegraded(),
      palette: this.commandAvailable("palette.open"),
    });
  }

  private computeSelectionSignature(snapshot: WindowSnapshot): string {
    return JSON.stringify({
      selected: snapshot.selectedTabId,
      multi: this.selectedIds().sort(),
    });
  }

  private updateSelectionInPlace(snapshot: WindowSnapshot): void {
    const selectedIds = new Set(this.selectedIds());
    for (const node of Array.from(this.root.querySelectorAll(".gt-tab-item[data-tab-id]"))) {
      const row = node as HTMLElement;
      const tabId = row.getAttribute("data-tab-id") ?? "";
      const live = snapshot.liveTabs.find((tab) => tab.tabId === tabId);
      row.classList.toggle("gt-selected", Boolean(live?.selected));
      row.classList.toggle("gt-multi", selectedIds.has(tabId));
    }
    this.renderSelectionBar(snapshot);
  }

  private iconButton(
    icon: string,
    title: string,
    handler: (event: MouseEvent) => void | Promise<void>,
    extraClass = "",
  ): HTMLButtonElement {
    const button = this.doc.createElement("button");
    button.type = "button";
    button.className = `gt-icon-btn${extraClass ? ` ${extraClass}` : ""}`;
    button.title = title;
    button.setAttribute("aria-label", title);
    button.appendChild(createIcon(this.doc, icon, 15));
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      void handler(event);
    });
    return button;
  }

  private applyChromeState(): void {
    const ui = this.deps.stateStore.peek().core.ui;
    this.doc.documentElement.setAttribute("data-gt-dock", ui.panelDock);
    this.root.hidden = !ui.panelOpen;
    this.launcher.hidden = ui.panelOpen;
    this.applyLauncherPosition();
    if (ui.panelDock === "bottom") {
      this.root.style.width = "";
      this.root.style.height = `${ui.panelHeight}px`;
      this.root.style.maxWidth = "";
    } else {
      this.root.style.height = "";
      this.root.style.width = `${ui.panelWidth}px`;
      this.root.style.maxWidth = "";
    }
  }

  /** Apply (and clamp) the persisted floating-button position. */
  private applyLauncherPosition(): void {
    if (this.launcherDragging) {
      return;
    }
    const position = this.deps.stateStore.peek().core.ui.launcherPosition;
    if (
      !position ||
      !Number.isFinite(position.left) ||
      !Number.isFinite(position.top)
    ) {
      this.launcher.style.removeProperty("left");
      this.launcher.style.removeProperty("top");
      this.launcher.style.removeProperty("right");
      return;
    }
    const rect = this.launcher.getBoundingClientRect();
    const win = this.deps.win as any;
    const vw = Number(win.innerWidth ?? 1200);
    const vh = Number(win.innerHeight ?? 800);
    // When the panel is open the launcher is hidden and has a zero rect; just
    // keep the saved coordinates until it is shown again (then clamp).
    let left = position.left;
    let top = position.top;
    if (rect.width > 0 && rect.height > 0) {
      left = Math.max(4, Math.min(left, Math.max(4, vw - rect.width - 4)));
      top = Math.max(4, Math.min(top, Math.max(4, vh - rect.height - 4)));
    }
    this.launcher.style.left = `${Math.round(left)}px`;
    this.launcher.style.top = `${Math.round(top)}px`;
    this.launcher.style.right = "auto";
  }

  /**
   * Drag the floating "Show panel" button anywhere in the window. A movement
   * threshold distinguishes a click (open panel) from a drag; the final
   * position is persisted through the command bus.
   */
  private bindLauncherDrag(): void {
    const launcher = this.launcher;
    const win = this.deps.win as any;
    interface LauncherDragState {
      pointerId: number;
      startX: number;
      startY: number;
      originLeft: number;
      originTop: number;
      left: number;
      top: number;
      moved: boolean;
    }
    let drag: LauncherDragState | null = null;

    const clampPosition = (left: number, top: number): { left: number; top: number } => {
      const rect = launcher.getBoundingClientRect();
      const vw = Number(win.innerWidth ?? 1200);
      const vh = Number(win.innerHeight ?? 800);
      const width = rect.width || 112;
      const height = rect.height || 30;
      return {
        left: Math.max(4, Math.min(left, Math.max(4, vw - width - 4))),
        top: Math.max(4, Math.min(top, Math.max(4, vh - height - 4))),
      };
    };

    const onMove = (event: PointerEvent): void => {
      if (!drag || event.pointerId !== drag.pointerId) {
        return;
      }
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) < 4) {
        return;
      }
      if (!drag.moved) {
        drag.moved = true;
        this.launcherDragging = true;
        launcher.classList.add("gt-launcher-dragging");
      }
      event.preventDefault();
      const pos = clampPosition(drag.originLeft + dx, drag.originTop + dy);
      drag.left = pos.left;
      drag.top = pos.top;
      launcher.style.left = `${Math.round(pos.left)}px`;
      launcher.style.top = `${Math.round(pos.top)}px`;
      launcher.style.right = "auto";
    };

    const detach = (): void => {
      win.removeEventListener("pointermove", onMove, true);
      win.removeEventListener("pointerup", onUp, true);
      win.removeEventListener("pointercancel", onCancel, true);
      this.abortLauncherDrag = undefined;
    };

    const finish = (event: PointerEvent, commit: boolean): void => {
      const current = drag;
      if (!current || event.pointerId !== current.pointerId) {
        return;
      }
      drag = null;
      detach();
      launcher.classList.remove("gt-launcher-dragging");
      if (!current.moved) {
        return;
      }
      this.launcherDragging = false;
      // Swallow the click that follows pointer-up after an actual drag.
      this.suppressLauncherClick = true;
      setTimeout(() => {
        this.suppressLauncherClick = false;
      }, 0);
      if (commit) {
        void this.exec("ui.setLauncherPosition", {
          left: Math.round(current.left),
          top: Math.round(current.top),
        });
      } else {
        this.applyLauncherPosition();
      }
    };

    function onUp(event: PointerEvent): void {
      finish(event, true);
    }
    function onCancel(event: PointerEvent): void {
      finish(event, false);
    }

    launcher.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || drag) {
        return;
      }
      const rect = launcher.getBoundingClientRect();
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originLeft: rect.left,
        originTop: rect.top,
        left: rect.left,
        top: rect.top,
        moved: false,
      };
      win.addEventListener("pointermove", onMove, true);
      win.addEventListener("pointerup", onUp, true);
      win.addEventListener("pointercancel", onCancel, true);
      this.abortLauncherDrag = () => {
        // Cancel an in-flight drag when the host/window is disposed.
        drag = null;
        detach();
        launcher.classList.remove("gt-launcher-dragging");
        this.launcherDragging = false;
      };
    });
  }

  private async exec(commandId: string, args?: Record<string, unknown>): Promise<CommandResult> {
    return this.deps.execute(commandId, { windowId: this.deps.windowId, ...(args ?? {}) });
  }

  private clearDrag(): void {
    for (const node of Array.from(
      this.root.querySelectorAll(
        ".gt-drop-target, .gt-dragging, .gt-drop-before, .gt-drop-after",
      ),
    )) {
      node.classList.remove(
        "gt-drop-target",
        "gt-dragging",
        "gt-drop-before",
        "gt-drop-after",
      );
    }
  }

  private updateSearchClear(): void {
    this.searchClear.hidden = !this.query;
  }

  private beginResize(event: MouseEvent): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const ui = this.deps.stateStore.peek().core.ui;
    const dock = ui.panelDock;
    const startX = event.clientX;
    const startY = event.clientY;
    const startWidth = this.root.getBoundingClientRect().width;
    const startHeight = this.root.getBoundingClientRect().height;
    let lastWidth = startWidth;
    let lastHeight = startHeight;
    this.resizeHandle.classList.add("gt-resizing");

    const onMove = (moveEvent: MouseEvent) => {
      if (dock === "bottom") {
        const height = Math.max(140, Math.min(640, startHeight + (startY - moveEvent.clientY)));
        lastHeight = height;
        this.root.style.height = `${height}px`;
      } else {
        const delta = dock === "left" ? moveEvent.clientX - startX : startX - moveEvent.clientX;
        const width = Math.max(220, Math.min(640, startWidth + delta));
        lastWidth = width;
        this.root.style.width = `${width}px`;
      }
    };
    const onUp = () => {
      this.resizeHandle.classList.remove("gt-resizing");
      this.deps.win.removeEventListener("mousemove", onMove, true);
      this.deps.win.removeEventListener("mouseup", onUp, true);
      void this.exec("ui.setPanelSize", {
        width: Math.round(lastWidth),
        height: Math.round(lastHeight),
      });
    };
    this.deps.win.addEventListener("mousemove", onMove, true);
    this.deps.win.addEventListener("mouseup", onUp, true);
  }

  private applyFilter(): void {
    const query = this.query.trim().toLowerCase();
    const matches = (text: string) => !query || text.toLowerCase().includes(query);
    let visibleRows = 0;
    let visibleGroups = 0;
    for (const card of Array.from(this.root.querySelectorAll(".gt-group"))) {
      const groupEl = card as HTMLElement;
      const name = groupEl.getAttribute("data-group-name") ?? "";
      const groupMatches = matches(name);
      let visibleTabs = 0;
      for (const row of Array.from(groupEl.querySelectorAll(".gt-tab-item"))) {
        const rowEl = row as HTMLElement;
        const title = rowEl.querySelector(".gt-tab-title")?.textContent ?? "";
        const show = groupMatches || matches(title);
        rowEl.hidden = !show;
        if (show) {
          visibleTabs += 1;
        }
      }
      const collapsed = groupEl.classList.contains("gt-collapsed");
      const members = groupEl.querySelector(".gt-members") as HTMLElement | null;
      if (members) {
        members.hidden = collapsed && !query;
      }
      const hint = groupEl.querySelector(".gt-collapsed-hint") as HTMLElement | null;
      if (hint) {
        hint.hidden = Boolean(query);
      }
      const hidden = Boolean(query) && !groupMatches && visibleTabs === 0;
      groupEl.hidden = hidden;
      if (!hidden) {
        visibleGroups += 1;
        visibleRows += visibleTabs;
      }
    }
    for (const section of Array.from(
      this.root.querySelectorAll(".gt-section:not(.gt-group)"),
    )) {
      const sectionEl = section as HTMLElement;
      const body = sectionEl.querySelector(".gt-section-body") as HTMLElement | null;
      if (!body) {
        continue;
      }
      const wasCollapsed = sectionEl.classList.contains("gt-section-collapsed");
      if (query && wasCollapsed) {
        body.hidden = false;
      } else {
        body.hidden = wasCollapsed;
      }
      let visible = 0;
      for (const row of Array.from(sectionEl.querySelectorAll(".gt-tab-item"))) {
        const rowEl = row as HTMLElement;
        const title = rowEl.querySelector(".gt-tab-title")?.textContent ?? "";
        const show = matches(title);
        rowEl.hidden = !show;
        if (show) {
          visible += 1;
        }
      }
      const hasRows = sectionEl.querySelectorAll(".gt-tab-item").length > 0;
      const hidden = Boolean(query) && visible === 0 && hasRows;
      sectionEl.hidden = hidden;
      if (!hidden) {
        visibleRows += visible;
      }
    }
    const searchEmpty = this.root.querySelector(".gt-search-empty") as HTMLElement | null;
    if (searchEmpty) {
      searchEmpty.hidden = !(query && visibleRows === 0 && visibleGroups === 0);
    }
  }

  private disposeSlots(): void {
    for (const slot of [...this.globalSlots, ...this.groupSlots]) {
      try {
        slot.dispose();
      } catch {
        // Ignore.
      }
    }
    this.globalSlots = [];
    this.groupSlots = [];
  }
}
