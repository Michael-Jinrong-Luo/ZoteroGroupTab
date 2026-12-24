import type { CommandResult, L10n } from "../../kernel/contracts";
import type { ScopedLogger } from "../../kernel/logger";
import type { Registry } from "../../kernel/registry";
import {
  GROUP_COLOR_HEX,
  type GroupView,
  type TabBinding,
  type WindowSnapshot,
} from "../../core/domain/types";
import { createIcon } from "../icons";
import { renderSlot, type RenderedSlot } from "../slots";
import type { MenuActionItem } from "../context-menu/context-menu";

const CHIP_HEIGHT = 22;
const CHIP_MIN_WIDTH = 44;
const CHIP_MAX_WIDTH = 136;
const CHIP_GAP = 6;
const CHIP_LEFT_PAD = 5;
const CHIP_RIGHT_PAD = 7;
const CHIP_CHEVRON = 10;
const CHIP_CHILD_GAP = 3;
const MENUBAR_GAP = 6;
const MENUBAR_SAFE_GAP = 8;
const MORE_CHIP_WIDTH = 38;

export type ChipPlacement = "tabbar" | "menubar";

export interface CollapseView {
  isNativeCollapsed(groupId: string): boolean;
  effectiveMode?(): string;
}

export interface GroupLayerDeps {
  win: Window;
  windowId: string;
  l10n: L10n;
  registry: Registry;
  logger: ScopedLogger;
  execute(commandId: string, args?: unknown): Promise<CommandResult>;
  openMenu(x: number, y: number, context: Record<string, unknown>): void;
  /** Opens a runtime-generated action menu (overflow chooser). */
  openActions(items: MenuActionItem[], x: number, y: number): void;
  getCollapse?: () => CollapseView | undefined;
  /** Live collapsed flag from the store, used to avoid stale click closures. */
  getGroupCollapsed?: (groupId: string) => boolean | undefined;
}

interface ChipRecord {
  chip: HTMLElement;
  slot: RenderedSlot | null;
  contentKey: string;
  handledAt: number;
}

interface MenubarAnchor {
  startX: number;
  limitX: number;
  y: number;
}

interface ComputedChip {
  view: GroupView;
  placement: ChipPlacement;
  chipX: number;
  chipY: number;
  chipWidth: number;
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

function cssAttr(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** Approximate rendered text width at the pill font size (CSS px). */
function textWidth(value: string): number {
  let width = 0;
  for (const char of value) {
    // CJK / full-width glyphs are close to twice as wide as Latin glyphs.
    width += /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(char)
      ? 10.2
      : 5.8;
  }
  return width;
}

/**
 * Chrome-like compact pill width. Count is only shown when collapsed so the
 * expanded leading label stays tiny; lock adds its glyph only when present.
 */
function estimateChipWidth(view: GroupView): number {
  const collapsed = Boolean(view.group.collapsed);
  let width = CHIP_LEFT_PAD + CHIP_CHEVRON + CHIP_CHILD_GAP + Math.min(96, textWidth(view.group.name)) + CHIP_RIGHT_PAD;
  if (collapsed) {
    width += CHIP_CHILD_GAP + Math.max(6, String(view.memberCount).length * 6.2);
  }
  if (view.group.locked) {
    // The lock badge is contributed by the group-lock feature through the
    // tabbar.groupChip.after slot (open window), not hard-coded here.
    width += CHIP_CHILD_GAP + 12;
  }
  return Math.round(Math.max(CHIP_MIN_WIDTH, Math.min(CHIP_MAX_WIDTH, width)));
}

/**
 * Native-tab-bar integration, Chrome-style:
 * - every grouped tab is painted with its group color (per-tab CSS rules,
 *   no overlay tint);
 * - an expanded group's compact pill leads its own tabs (before the first
 *   member, with margin-left reserved so it does not cover a neighbour);
 * - a natively collapsed group hides every member, leaves no placeholder in
 *   the tab bar and shows its pill next to the Help menu instead; several
 *   collapsed pills line up after Help and overflow into a compact "+N" pill;
 * - chip elements are reused across updates so a refresh between mousedown
 *   and mouseup can never swallow a click;
 * - never inserts nodes into Zotero's React tree.
 */
export class GroupLayer {
  private readonly deps: GroupLayerDeps;
  private readonly doc: Document;
  private readonly root: HTMLElement;
  private readonly layoutStyle: HTMLStyleElement;
  private readonly reserveStyle: HTMLStyleElement;
  private readonly chips = new Map<string, ChipRecord>();
  private overflowChip: HTMLElement | null = null;
  private overflowGroupIds: string[] = [];
  private current: WindowSnapshot | null = null;
  private lastLayout = "";
  private arrowSyncTimer: ReturnType<typeof setTimeout> | undefined;
  private arrowSyncRetries = 0;

  constructor(deps: GroupLayerDeps) {
    this.deps = deps;
    this.doc = deps.win.document;
    this.root = this.doc.createElement("div");
    this.root.id = "grouptab-root";
    this.root.setAttribute("data-gt-owner", "grouptab");
    this.root.hidden = true;
    this.doc.documentElement.appendChild(this.root);
    this.layoutStyle = this.doc.createElement("style");
    this.layoutStyle.id = "grouptab-overlay-layout";
    this.layoutStyle.setAttribute("data-gt-owner", "grouptab");
    (this.doc.head ?? this.doc.documentElement).appendChild(this.layoutStyle);
    this.reserveStyle = this.doc.createElement("style");
    this.reserveStyle.id = "grouptab-chip-reserve";
    this.reserveStyle.setAttribute("data-gt-owner", "grouptab");
    (this.doc.head ?? this.doc.documentElement).appendChild(this.reserveStyle);
  }

  refresh(): void {
    this.lastLayout = "";
  }

  update(snapshot: WindowSnapshot): void {
    this.current = snapshot;
    const doc = this.doc;
    const container = doc.getElementById("tab-bar-container") as HTMLElement | null;
    if (!container) {
      this.hide();
      return;
    }
    const containerRect = container.getBoundingClientRect();
    if (containerRect.width <= 0 || containerRect.height <= 0) {
      this.hide();
      return;
    }
    // `.tabs` is the horizontally scrolled viewport between the scroll arrows.
    // Chips must be placed relative to this strip, not the full container
    // (which includes the arrow buttons and other title-bar controls).
    const strip = (container.querySelector(".tabs-wrapper > .tabs") ??
      container.querySelector(".tabs")) as HTMLElement | null;
    const stripRect = (strip ?? container).getBoundingClientRect();
    if (stripRect.width <= 0 || stripRect.height <= 0) {
      this.hide();
      return;
    }
    const collapse = this.deps.getCollapse?.();

    // Paint grouped native tabs with their group color directly.
    const colorRules: string[] = [];
    for (const view of snapshot.groups) {
      if (!view.members.length) {
        continue;
      }
      const hex = GROUP_COLOR_HEX[view.group.color] ?? "#3b73d9";
      const fg = contrastColor(hex);
      for (const member of view.members) {
        const id = cssAttr(member.tabId);
        const base = `.tabs-wrapper .tab[data-id="${id}"]`;
        colorRules.push(
          `${base} { background-color: color-mix(in srgb, ${hex} 86%, var(--color-tabbar, #f2f2f2)) !important; color: ${fg} !important; border-radius: 7px !important; box-shadow: none !important; }`,
          `${base}.selected { background-color: ${hex} !important; color: ${fg} !important; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.22) !important; }`,
          `${base}:not(.selected):hover { background-color: color-mix(in srgb, ${hex} 92%, #ffffff) !important; }`,
          `${base} .tab-name, ${base} .tab-icon, ${base} .tab-close { color: ${fg} !important; }`,
          `${base} .tab-name { mask-image: none !important; -webkit-mask-image: none !important; text-overflow: ellipsis; }`,
          `${base} .tab-close:hover, ${base} .tab-audio-status:hover { background-color: color-mix(in srgb, ${fg} 20%, transparent) !important; }`,
        );
      }
    }
    const layout = colorRules.join("\n");
    if (layout !== this.lastLayout) {
      this.lastLayout = layout;
      this.layoutStyle.textContent = layout;
    }

    // Measure current tab rects while keeping existing reservations in place.
    // Clearing reserveStyle here would temporarily shrink scrollWidth and make
    // the browser clamp scrollLeft to the unreserved maximum, which prevented
    // the tab-strip scroll arrows from ever scrolling past the first groups.
    // Relative tab order is unaffected by margins, so the leading member of
    // each group can still be chosen from these rects.
    const rects = new Map<string, DOMRect>();
    for (const node of Array.from(doc.querySelectorAll(".tabs-wrapper .tab[data-id]"))) {
      const id = node.getAttribute("data-id");
      if (id) {
        rects.set(id, node.getBoundingClientRect());
      }
    }

    interface PendingTabbar {
      view: GroupView;
      width: number;
      firstTabId: string;
    }
    interface PendingMenubar {
      view: GroupView;
      width: number;
    }
    const tabbarPending: PendingTabbar[] = [];
    const menubarPending: PendingMenubar[] = [];
    const reserveRules: string[] = [];

    for (const view of snapshot.groups) {
      if (!view.members.length) {
        continue;
      }
      const nativeCollapsed = Boolean(
        view.group.collapsed && collapse?.isNativeCollapsed(view.group.id),
      );
      const width = estimateChipWidth(view);
      if (nativeCollapsed) {
        menubarPending.push({ view, width });
        continue;
      }
      const memberRects = view.members
        .map((member) => ({ member, rect: rects.get(member.tabId) }))
        .filter((item): item is { member: TabBinding; rect: DOMRect } =>
          Boolean(item.rect && item.rect.width > 0),
        )
        // The pill permanently leads the group's first tab in tab-bar order.
        .sort((a, b) => a.rect.left - b.rect.left);
      if (!memberRects.length) {
        continue;
      }
      // Reserve the leading space on the leading tab even when it is scrolled
      // out of view. Moving the reservation to the "first visible member" made
      // the tab strip layout jump while scrolling and let the chip land over
      // the scroll arrows / other title-bar controls.
      const firstEntry = memberRects[0]!;
      tabbarPending.push({ view, width, firstTabId: firstEntry.member.tabId });
      reserveRules.push(
        `.tabs-wrapper .tab[data-id="${cssAttr(firstEntry.member.tabId)}"] { margin-left: ${width + CHIP_GAP}px !important; }`,
      );
    }

    const computed: ComputedChip[] = [];
    let morePlan: { x: number; y: number; count: number } | null = null;
    this.overflowGroupIds = [];
    const menubar = menubarPending.length ? this.measureMenubar() : null;
    if (menubar) {
      const widths = menubarPending.map((item) => item.width);
      const total =
        widths.reduce((sum, width) => sum + width, 0) +
        MENUBAR_GAP * Math.max(0, widths.length - 1);
      const available = menubar.limitX - menubar.startX;
      let fitCount = widths.length;
      if (total > available) {
        // Reserve room for the overflow pill, then greedily fit whole pills.
        const budget = available - (MORE_CHIP_WIDTH + MENUBAR_GAP);
        fitCount = 0;
        if (budget > 0) {
          let used = 0;
          for (const width of widths) {
            const need = width + (fitCount > 0 ? MENUBAR_GAP : 0);
            if (used + need > budget) {
              break;
            }
            used += need;
            fitCount += 1;
          }
        }
      }
      let x = menubar.startX;
      for (let i = 0; i < fitCount; i++) {
        const item = menubarPending[i]!;
        computed.push({
          view: item.view,
          placement: "menubar",
          chipX: Math.round(x),
          chipY: menubar.y,
          chipWidth: item.width,
        });
        x += item.width + MENUBAR_GAP;
      }
      const rest = menubarPending.slice(fitCount);
      if (rest.length && x + MORE_CHIP_WIDTH <= menubar.limitX) {
        morePlan = { x: Math.round(x), y: menubar.y, count: rest.length };
        this.overflowGroupIds = rest.map((item) => item.view.group.id);
      }
    }

    // Apply the leading space and then read the post-reservation first-tab
    // geometry so the pill sits exactly in the slack we just opened.
    const reserveText = reserveRules.join("\n");
    if (this.reserveStyle.textContent !== reserveText) {
      this.reserveStyle.textContent = reserveText;
    }
    for (const pending of tabbarPending) {
      const firstNode = doc.querySelector(
        `.tabs-wrapper .tab[data-id="${cssAttr(pending.firstTabId)}"]`,
      ) as HTMLElement | null;
      if (!firstNode) {
        continue;
      }
      const rect = firstNode.getBoundingClientRect();
      if (rect.width <= 0) {
        continue;
      }
      const chipX = Math.round(rect.left - CHIP_GAP - pending.width);
      const chipY = Math.round(rect.top + Math.max(1, (rect.height - CHIP_HEIGHT) / 2));
      // Only draw a pill that fits completely inside the native scroll strip.
      // Partially visible pills must never overlap the scroll arrows / titlebar.
      // Allow 1px because the strip's CSS padding is 1px and the reservation
      // puts the leading pill at `strip.left + 1`.
      if (
        chipX < stripRect.left - 1 ||
        chipX + pending.width > stripRect.right + 1
      ) {
        continue;
      }
      computed.push({
        view: pending.view,
        placement: "tabbar",
        chipX,
        chipY,
        chipWidth: pending.width,
      });
    }

    // Remove chips whose groups are gone or scrolled out of view.
    const liveIds = new Set(computed.map((item) => item.view.group.id));
    for (const [groupId, record] of [...this.chips]) {
      if (!liveIds.has(groupId)) {
        this.disposeRecord(record);
        this.chips.delete(groupId);
      }
    }

    this.root.hidden = computed.length === 0 && !morePlan;
    for (const item of computed) {
      const { view } = item;
      const hex = GROUP_COLOR_HEX[view.group.color] ?? "#3b73d9";
      const fg = contrastColor(hex);
      const canCollapse =
        this.deps.registry.has("commands", "group.toggleCollapse") &&
        collapse?.effectiveMode?.() !== "off";
      const contentKey = JSON.stringify([
        view.group.id,
        view.group.name,
        view.group.color,
        view.group.collapsed,
        view.group.locked,
        view.memberCount,
        canCollapse,
        item.placement,
      ]);

      let record = this.chips.get(view.group.id);
      if (!record) {
        const chip = doc.createElement("div");
        chip.className = "gt-chip";
        chip.setAttribute("role", "button");
        chip.setAttribute("tabindex", "0");
        chip.setAttribute("data-group-id", view.group.id);
        record = {
          chip,
          slot: null,
          contentKey: "",
          handledAt: 0,
        };
        const rec = record;
        const groupId = view.group.id;
        const isSlotTarget = (event: Event): boolean => {
          const target = event.target as HTMLElement | null;
          return Boolean(target?.closest(".gt-slot, button"));
        };
        chip.addEventListener("pointerdown", (event) => {
          if ((event as PointerEvent).button !== 0 || isSlotTarget(event)) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          rec.handledAt = Date.now();
          this.activateGroup(groupId, event.altKey);
        });
        chip.addEventListener("mousedown", (event) => {
          // Fallback for environments without PointerEvent.
          if (event.button !== 0 || isSlotTarget(event)) {
            return;
          }
          if (Date.now() - rec.handledAt < 500) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          rec.handledAt = Date.now();
          this.activateGroup(groupId, event.altKey);
        });
        chip.addEventListener("click", (event) => {
          if (isSlotTarget(event)) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          // Already handled on press; ignore the synthetic click that follows.
          if (Date.now() - rec.handledAt < 500) {
            return;
          }
          this.activateGroup(groupId, event.altKey);
        });
        chip.addEventListener("keydown", (event) => {
          // Enter activates a focused chip. Space is intentionally not handled:
          // it belongs to the PDF reader / page scrolling, and handling it on a
          // focused chip made holding Space repeatedly toggle the group.
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            this.activateGroup(groupId, event.altKey);
          }
        });
        chip.addEventListener("contextmenu", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.openGroupMenu(groupId, event.clientX, event.clientY);
        });
        this.chips.set(groupId, record);
        this.root.appendChild(chip);
      }

      const chip = record.chip;
      chip.className = `gt-chip${view.group.collapsed ? " gt-chip-collapsed" : ""}${item.placement === "menubar" ? " gt-chip-menubar" : ""}`;
      chip.setAttribute("data-group-id", view.group.id);
      chip.setAttribute("data-gt-placement", item.placement);
      chip.setAttribute("aria-label", view.group.name);
      chip.setAttribute("aria-expanded", view.group.collapsed ? "false" : "true");
      chip.removeAttribute("title");
      chip.style.left = `${item.chipX}px`;
      chip.style.top = `${item.chipY}px`;
      chip.style.width = `${item.chipWidth}px`;
      chip.style.setProperty("--gt-group-color", hex);
      chip.style.setProperty("--gt-group-fg", fg);

      if (record.contentKey !== contentKey) {
        record.contentKey = contentKey;
        if (record.slot) {
          try {
            record.slot.dispose();
          } catch {
            // Ignore.
          }
          record.slot = null;
        }
        while (chip.firstChild) {
          chip.removeChild(chip.firstChild);
        }
        const chevron = doc.createElement("span");
        chevron.className = "gt-chip-chevron";
        chevron.appendChild(
          createIcon(doc, view.group.collapsed ? "chevron-right" : "chevron-down", 10),
        );
        chip.appendChild(chevron);

        const name = doc.createElement("span");
        name.className = "gt-chip-name";
        name.textContent = view.group.name;
        chip.appendChild(name);

        // Count only when collapsed: keeps the expanded Chrome-style label tiny.
        if (view.group.collapsed) {
          const count = doc.createElement("span");
          count.className = "gt-chip-count";
          count.textContent = String(view.memberCount);
          chip.appendChild(count);
        }

        const slotCtx = {
          windowId: this.deps.windowId,
          group: view.group,
          members: view.members,
          placement: item.placement,
          l10n: this.deps.l10n,
          execute: (commandId: string, args?: Record<string, unknown>) =>
            this.deps.execute(commandId, { windowId: this.deps.windowId, ...(args ?? {}) }),
        };
        const slot = renderSlot(
          doc,
          "tabbar.groupChip.after",
          slotCtx,
          this.deps.registry,
          this.deps.logger,
        );
        if (slot.container.childNodes.length) {
          chip.appendChild(slot.container);
          record.slot = slot;
        } else {
          slot.dispose();
        }
      }
    }

    this.updateOverflow(morePlan);
    this.syncNativeScrollable();
  }

  dispose(): void {
    if (this.arrowSyncTimer !== undefined) {
      clearTimeout(this.arrowSyncTimer);
      this.arrowSyncTimer = undefined;
    }
    this.clearNodes();
    this.removeOverflow();
    try {
      this.layoutStyle.remove();
      this.reserveStyle.remove();
      this.root.remove();
    } catch {
      // Ignore.
    }
  }

  /**
   * Zotero decides whether to show the native tab-strip scroll arrows from
   * `.tab-bar-inner-container.scrollable`, refreshed only by React tab updates
   * and (throttled) window resize events. Our injected leading margins can
   * make the strip scrollable after that check already ran — for example in a
   * maximized window where all tabs fit before the group pills are reserved.
   * Re-run Zotero's own resize handler when its state disagrees with the real
   * scrollWidth; this adds/removes the arrows exactly as a window resize would.
   */
  private syncNativeScrollable(): void {
    const container = this.doc.getElementById("tab-bar-container") as HTMLElement | null;
    if (!container) {
      return;
    }
    const inner = container.querySelector(".tab-bar-inner-container") as HTMLElement | null;
    const strip = (container.querySelector(".tabs-wrapper > .tabs") ??
      container.querySelector(".tabs")) as HTMLElement | null;
    if (!inner || !strip) {
      return;
    }
    const scrollable = strip.scrollWidth !== strip.clientWidth;
    const markedScrollable = inner.classList.contains("scrollable");
    if (scrollable === markedScrollable) {
      this.arrowSyncRetries = 0;
      return;
    }
    if (this.arrowSyncTimer !== undefined || this.arrowSyncRetries >= 3) {
      return;
    }
    this.arrowSyncRetries += 1;
    try {
      this.deps.win.dispatchEvent(new (this.deps.win as any).Event("resize"));
    } catch {
      // Ignore; the next real resize will still refresh Zotero's state.
    }
    // Zotero's resize listener is throttled with a 300ms trailing call. Check
    // once after that has run; retry (bounded) if its state is still stale.
    this.arrowSyncTimer = setTimeout(() => {
      this.arrowSyncTimer = undefined;
      this.syncNativeScrollable();
    }, 500);
  }

  private measureMenubar(): MenubarAnchor | null {
    const doc = this.doc;
    const menubar = doc.getElementById("toolbar-menubar") as HTMLElement | null;
    const help = doc.getElementById("helpMenu") as HTMLElement | null;
    if (!menubar || !help) {
      return null;
    }
    const bar = menubar.getBoundingClientRect();
    const helpRect = help.getBoundingClientRect();
    if (bar.width <= 0 || bar.height <= 0 || helpRect.width <= 0 || helpRect.height <= 0) {
      return null;
    }
    const buttons = doc.querySelector(".titlebar-buttonbox") as HTMLElement | null;
    const buttonsRect = buttons?.getBoundingClientRect();
    const rightEdge = Math.min(
      bar.right,
      buttonsRect && buttonsRect.width > 0 ? buttonsRect.left : bar.right,
    );
    const limitX = rightEdge - MENUBAR_SAFE_GAP;
    const startX = Math.ceil(helpRect.right + MENUBAR_GAP);
    if (limitX <= startX) {
      return null;
    }
    const y = Math.round(bar.top + Math.max(1, (bar.height - CHIP_HEIGHT) / 2));
    return { startX, limitX, y };
  }

  private updateOverflow(plan: { x: number; y: number; count: number } | null): void {
    if (!plan || plan.count <= 0) {
      this.removeOverflow();
      return;
    }
    let chip = this.overflowChip;
    if (!chip) {
      chip = this.doc.createElement("div");
      chip.className = "gt-chip gt-chip-more";
      chip.setAttribute("role", "button");
      chip.setAttribute("tabindex", "0");
      chip.setAttribute("data-gt-role", "overflow");
      chip.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const rect = chip!.getBoundingClientRect();
        this.openOverflowMenu(Math.round(rect.left), Math.round(rect.bottom + 2));
      });
      chip.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          const rect = chip!.getBoundingClientRect();
          this.openOverflowMenu(Math.round(rect.left), Math.round(rect.bottom + 2));
        }
      });
      this.overflowChip = chip;
      this.root.appendChild(chip);
    }
    chip.style.left = `${plan.x}px`;
    chip.style.top = `${plan.y}px`;
    chip.style.width = `${MORE_CHIP_WIDTH}px`;
    const label = this.deps.l10n.t("grouptab-more-collapsed", { count: plan.count });
    chip.setAttribute("aria-label", label);
    chip.title = label;
    const contentKey = String(plan.count);
    if (chip.getAttribute("data-gt-content-key") !== contentKey) {
      chip.setAttribute("data-gt-content-key", contentKey);
      while (chip.firstChild) {
        chip.removeChild(chip.firstChild);
      }
      const icon = this.doc.createElement("span");
      icon.className = "gt-chip-chevron";
      icon.appendChild(createIcon(this.doc, "more", 13));
      chip.appendChild(icon);
      const count = this.doc.createElement("span");
      count.className = "gt-chip-count";
      count.textContent = String(plan.count);
      chip.appendChild(count);
    }
  }

  private removeOverflow(): void {
    if (this.overflowChip) {
      this.overflowChip.remove();
      this.overflowChip = null;
    }
    this.overflowGroupIds = [];
  }

  private openOverflowMenu(x: number, y: number): void {
    const snapshot = this.current;
    if (!snapshot) {
      return;
    }
    const items: MenuActionItem[] = [];
    for (const groupId of this.overflowGroupIds) {
      const view = snapshot.groups.find((item) => item.group.id === groupId);
      if (!view) {
        continue;
      }
      items.push({
        id: `group-collapse.overflow.${groupId}`,
        label: view.group.name,
        meta: String(view.memberCount),
        color: GROUP_COLOR_HEX[view.group.color] ?? "#3b73d9",
        onSelect: (event) => {
          // Alt + click on an entry in the "more" chooser solo-expands that
          // group; a normal click keeps the existing expand behavior.
          if (
            event?.altKey &&
            this.deps.registry.has("commands", "group.expandSolo")
          ) {
            void this.deps.execute("group.expandSolo", {
              windowId: this.deps.windowId,
              groupId,
            });
            return;
          }
          void this.deps.execute("group.toggleCollapse", {
            windowId: this.deps.windowId,
            groupId,
            collapsed: false,
          });
        },
        onContextMenu: (event) => {
          // Right-clicking an overflow entry opens the same group actions menu
          // as right-clicking its chip (rename, archive, collapse, …).
          this.openGroupMenu(groupId, event.clientX, event.clientY);
        },
      });
    }
    if (items.length) {
      this.deps.openActions(items, x, y);
    }
  }

  private activateGroup(groupId: string, altKey = false): void {
    const view = this.current?.groups.find((item) => item.group.id === groupId);
    if (!view) {
      return;
    }
    const collapse = this.deps.getCollapse?.();
    const canCollapse =
      this.deps.registry.has("commands", "group.toggleCollapse") &&
      collapse?.effectiveMode?.() !== "off";
    if (canCollapse) {
      const collapsed = this.deps.getGroupCollapsed?.(groupId) ?? view.group.collapsed;
      // One press on the group pill toggles collapse/expand (Chrome-style).
      if (
        collapsed &&
        altKey &&
        this.deps.registry.has("commands", "group.expandSolo")
      ) {
        // Alt + click on a collapsed group expands only that group.
        void this.deps.execute("group.expandSolo", {
          windowId: this.deps.windowId,
          groupId,
        });
        return;
      }
      void this.deps.execute("group.toggleCollapse", {
        windowId: this.deps.windowId,
        groupId,
        collapsed: !collapsed,
      });
    } else {
      void this.deps.execute("group.focus", {
        windowId: this.deps.windowId,
        groupId,
      });
    }
  }

  private openGroupMenu(groupId: string, x: number, y: number): void {
    const view = this.current?.groups.find((item) => item.group.id === groupId);
    if (!view) {
      return;
    }
    this.deps.openMenu(x, y, {
      windowId: this.deps.windowId,
      groupId,
      group: view.group,
      members: view.members,
    });
  }

  private disposeRecord(record: ChipRecord): void {
    try {
      record.slot?.dispose();
    } catch {
      // Ignore.
    }
    record.slot = null;
    try {
      record.chip.remove();
    } catch {
      // Ignore.
    }
  }

  private hide(): void {
    this.root.hidden = true;
    this.clearNodes();
    this.removeOverflow();
    if (this.lastLayout !== "") {
      this.lastLayout = "";
      this.layoutStyle.textContent = "";
    }
    this.reserveStyle.textContent = "";
  }

  private clearNodes(): void {
    for (const record of this.chips.values()) {
      this.disposeRecord(record);
    }
    this.chips.clear();
  }
}
