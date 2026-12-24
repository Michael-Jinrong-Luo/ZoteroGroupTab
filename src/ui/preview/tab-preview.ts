import type { L10n } from "../../kernel/contracts";
import type { ScopedLogger } from "../../kernel/logger";
import type { ServiceContainer } from "../../kernel/services";
import type { StateStore } from "../../kernel/state-store";
import type { ItemFacts, ItemPort, TabPort } from "../../core/ports";
import type { WindowSnapshot } from "../../core/domain/types";
import { GROUP_COLOR_HEX } from "../../core/domain/types";
import {
  normalizePreviewShortcut,
  previewShortcutTokens,
  shortcutTokenForEvent,
} from "../../core/preview-shortcut";
import { createIcon } from "../icons";

export interface TabPreviewDeps {
  win: Window;
  windowId: string;
  l10n: L10n;
  services: ServiceContainer;
  stateStore: StateStore;
  logger: ScopedLogger;
  getSnapshot(): WindowSnapshot;
}

interface ReadingLike {
  get(itemID: number): "to-read" | "reading" | "done" | undefined;
}

interface FactsCacheEntry {
  facts: ItemFacts | undefined;
  at: number;
}

const SHOW_DELAY_MS = 240;
const HIDE_GRACE_MS = 120;
const CACHE_TTL_MS = 60_000;
const THUMB_REFRESH_MS = 900;
const CARD_WIDTH = 340;
const THUMB_WIDTH = 340;
const THUMB_HEIGHT = 212;

/**
 * Chrome-like tab hover card: a live thumbnail captured from the tab's own
 * content browsing context (reader <browser> or note editor <iframe>) plus
 * full title, authors, year / publication, tags, group and reading status.
 * Zotero's own title tooltip is suppressed while the card is visible so the
 * information is never shown twice. Controlled by `core.ui.previewEnabled`.
 */
export class TabPreviewController {
  private readonly deps: TabPreviewDeps;
  private readonly doc: Document;
  private card: HTMLElement | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private thumbTimer: ReturnType<typeof setInterval> | undefined;
  private thumbSeq = 0;
  private hoverTabId: string | null = null;
  private hoverAnchor: HTMLElement | null = null;
  private requestSeq = 0;
  private readonly cache = new Map<number, FactsCacheEntry>();
  private readonly listeners: Array<() => void> = [];
  private readonly suppressedTitles = new Map<HTMLElement, string>();
  /**
   * Delayed hide: Zotero re-renders a tab after its reader finishes loading,
   * which briefly produces a mouseout for the old DOM node. Waiting a moment
   * lets the same tab be adopted instead of flashing the card.
   */
  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  private hideNeedsHoverCheck = false;
  private largeCard: HTMLElement | null = null;
  private largeSeq = 0;
  private largeRetryTimer: ReturnType<typeof setTimeout> | undefined;
  private largeSyncTimer: ReturnType<typeof setInterval> | undefined;
  private readonly pressedKeys = new Set<string>();
  private readonly frameKeyTargets = new Map<
    Window,
    { down: (event: Event) => void; up: (event: Event) => void }
  >();

  constructor(deps: TabPreviewDeps) {
    this.deps = deps;
    this.doc = deps.win.document;
    this.attach();
  }

  hide(): void {
    this.hideNeedsHoverCheck = false;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.cancelHideTimer();
    this.stopThumbnails();
    this.closeLargePreview(false);
    this.pressedKeys.clear();
    this.clearFrameKeyTargets();
    this.hoverTabId = null;
    this.hoverAnchor = null;
    this.requestSeq += 1;
    const card = this.card;
    this.card = null;
    this.clearThumbCanvas(card);
    card?.remove();
    this.restoreNativeTooltips();
  }

  dispose(): void {
    this.hide();
    for (const off of this.listeners.splice(0)) {
      try {
        off();
      } catch {
        // Ignore.
      }
    }
  }

  // ---------------------------------------------------------------- internal

  private attach(): void {
    const doc = this.doc;
    const onOver = (event: Event) => this.handleOver(event as MouseEvent);
    const onOut = (event: Event) => this.handleOut(event as MouseEvent);
    const onScroll = () => this.handleScroll();
    const onDown = () => this.hide();
    const onLeave = () => this.hide();
    const onKeyDown = (event: Event) => this.handlePreviewKeyDown(event as KeyboardEvent);
    const onKeyUp = (event: Event) => this.handlePreviewKeyUp(event as KeyboardEvent);
    const onBlur = () => this.handlePreviewBlur();
    doc.addEventListener("mouseover", onOver, true);
    doc.addEventListener("mouseout", onOut, true);
    doc.addEventListener("mousedown", onDown, true);
    this.deps.win.addEventListener("scroll", onScroll, true);
    this.deps.win.addEventListener("mouseleave", onLeave);
    this.deps.win.addEventListener("keydown", onKeyDown, true);
    this.deps.win.addEventListener("keyup", onKeyUp, true);
    this.deps.win.addEventListener("blur", onBlur);
    this.listeners.push(
      () => doc.removeEventListener("mouseover", onOver, true),
      () => doc.removeEventListener("mouseout", onOut, true),
      () => doc.removeEventListener("mousedown", onDown, true),
      () => this.deps.win.removeEventListener("scroll", onScroll, true),
      () => this.deps.win.removeEventListener("mouseleave", onLeave),
      () => this.deps.win.removeEventListener("keydown", onKeyDown, true),
      () => this.deps.win.removeEventListener("keyup", onKeyUp, true),
      () => this.deps.win.removeEventListener("blur", onBlur),
    );
  }

  private previewEnabled(): boolean {
    try {
      return this.deps.stateStore.peek().core.ui.previewEnabled !== false;
    } catch {
      return true;
    }
  }

  private findAnchor(target: EventTarget | null): HTMLElement | null {
    const element = target as Element | null;
    if (!element || typeof element.closest !== "function") {
      return null;
    }
    const sidebarRow = element.closest(".gt-tab-item[data-tab-id]") as HTMLElement | null;
    if (sidebarRow) {
      return sidebarRow;
    }
    return element.closest(".tabs-wrapper .tab[data-id]") as HTMLElement | null;
  }

  private tabIdOf(anchor: HTMLElement): string | null {
    return anchor.getAttribute("data-tab-id") ?? anchor.getAttribute("data-id");
  }

  private handleOver(event: MouseEvent): void {
    if (!this.previewEnabled()) {
      return;
    }
    const anchor = this.findAnchor(event.target);
    if (!anchor) {
      return;
    }
    const tabId = this.tabIdOf(anchor);
    if (!tabId) {
      return;
    }
    if (this.hoverTabId === tabId) {
      // Same tab. Zotero re-renders a tab's DOM when a reader finishes loading;
      // adopt the fresh node and keep the current card instead of flashing it.
      this.cancelHideTimer();
      if (this.hoverAnchor !== anchor) {
        this.adoptAnchor(anchor);
      }
      return;
    }
    this.cancelHideTimer();
    this.hide();
    this.hoverTabId = tabId;
    this.hoverAnchor = anchor;
    if (anchor.classList.contains("tab")) {
      this.suppressNativeTooltip(anchor);
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.show(tabId, anchor);
    }, SHOW_DELAY_MS);
  }

  private handleOut(event: MouseEvent): void {
    const anchor = this.hoverAnchor;
    if (!anchor) {
      return;
    }
    const related = event.relatedTarget as Node | null;
    if (related && anchor.contains(related)) {
      return;
    }
    if (!related && event.target !== anchor) {
      // Zotero re-renders children inside the hovered tab while its reader
      // loads; removing the old child produces a bubbling mouseout with no
      // relatedTarget even though the pointer never left the tab.
      try {
        if (anchor.contains(event.target as Node)) {
          return;
        }
      } catch {
        // Ignore and continue as a normal leave.
      }
    }
    const nextAnchor = this.findAnchor(related);
    if (nextAnchor === anchor) {
      return;
    }
    // A mouseout without a relatedTarget can come from Zotero re-rendering
    // the tab while its reader loads. Verify the pointer is really gone with
    // :hover before hiding (see scheduleHide()).
    this.hideNeedsHoverCheck = !related;
    this.scheduleHide();
  }

  private scheduleHide(): void {
    if (this.hideTimer !== undefined) {
      return;
    }
    let attempts = 0;
    const attempt = (): void => {
      this.hideTimer = undefined;
      if (this.hideNeedsHoverCheck && this.hoverAnchor?.isConnected) {
        let hovered = false;
        try {
          hovered = this.hoverAnchor.matches(":hover");
        } catch {
          // Treat as not hovered.
        }
        if (hovered) {
          this.hideNeedsHoverCheck = false;
          if (this.card) {
            this.position(this.card, this.hoverAnchor);
          }
          return;
        }
      }
      // Zotero re-renders a tab when its reader finishes loading. If the old
      // anchor was removed but a fresh node for the same tab exists, adopt it
      // and keep the preview instead of flashing.
      if (this.hoverTabId && this.hoverAnchor && !this.hoverAnchor.isConnected) {
        const replacement = this.findAnchorForTab(this.hoverTabId);
        if (replacement) {
          this.adoptAnchor(replacement);
          return;
        }
        // The tab bar may be between the remove and re-insert steps of a
        // React re-render. Wait briefly for the new node before giving up.
        if (attempts < 12) {
          attempts += 1;
          this.hideTimer = setTimeout(attempt, 100);
          return;
        }
      }
      this.hide();
    };
    this.hideTimer = setTimeout(attempt, HIDE_GRACE_MS);
  }

  private cancelHideTimer(): void {
    if (this.hideTimer !== undefined) {
      clearTimeout(this.hideTimer);
      this.hideTimer = undefined;
    }
    this.hideNeedsHoverCheck = false;
  }

  private adoptAnchor(anchor: HTMLElement): void {
    this.hoverAnchor = anchor;
    if (anchor.classList.contains("tab")) {
      this.suppressNativeTooltip(anchor);
    }
    if (this.card) {
      this.position(this.card, anchor);
    }
  }

  private findAnchorForTab(tabId: string): HTMLElement | null {
    try {
      const candidates = this.doc.querySelectorAll(
        ".tabs-wrapper .tab[data-id], .gt-tab-item[data-tab-id]",
      );
      for (const node of Array.from(candidates) as HTMLElement[]) {
        if (this.tabIdOf(node) === tabId) {
          return node;
        }
      }
    } catch {
      // Ignore lookup failures.
    }
    return null;
  }

  /**
   * Scroll from unrelated content (e.g. the reader finishing its layout) must
   * not hide a hovered card. Reposition against the anchor instead; hide only
   * if the anchor itself has scrolled out of view.
   */
  private handleScroll(): void {
    if (!this.hoverAnchor) {
      return;
    }
    if (!this.hoverAnchor.isConnected) {
      this.scheduleHide();
      return;
    }
    const rect = this.hoverAnchor.getBoundingClientRect();
    const height = Number((this.deps.win as any).innerHeight) || 0;
    if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 0 || rect.top >= height) {
      this.hide();
      return;
    }
    if (this.card) {
      this.position(this.card, this.hoverAnchor);
    }
  }

  /**
   * Removes the native tab title attributes so Zotero's own tooltip does not
   * overlap the preview card. Restored as soon as the card hides.
   */
  private suppressNativeTooltip(anchor: HTMLElement): void {
    const targets: HTMLElement[] = [anchor];
    for (const node of Array.from(anchor.querySelectorAll(".tab-name")) as HTMLElement[]) {
      targets.push(node);
    }
    for (const node of targets) {
      const title = node.getAttribute("title");
      if (title !== null) {
        if (!this.suppressedTitles.has(node)) {
          this.suppressedTitles.set(node, title);
        }
        node.removeAttribute("title");
      }
    }
    try {
      (this.doc.getElementById("html-tooltip") as any)?.hidePopup?.();
    } catch {
      // Ignore tooltip hide failures.
    }
  }

  private restoreNativeTooltips(): void {
    for (const [node, title] of this.suppressedTitles) {
      try {
        if (node.isConnected) {
          node.setAttribute("title", title);
        }
      } catch {
        // Ignore.
      }
    }
    this.suppressedTitles.clear();
  }

  private async getFacts(itemID: number): Promise<ItemFacts | undefined> {
    const cached = this.cache.get(itemID);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
      return cached.facts;
    }
    const itemPort = this.deps.services.tryGet<ItemPort>("itemPort");
    if (!itemPort?.getFacts) {
      return undefined;
    }
    let facts: ItemFacts | undefined;
    try {
      facts = await itemPort.getFacts(itemID);
    } catch {
      facts = undefined;
    }
    this.cache.set(itemID, { facts, at: Date.now() });
    return facts;
  }

  private async show(tabId: string, anchor: HTMLElement): Promise<void> {
    if (!this.previewEnabled() || !anchor.isConnected) {
      return;
    }
    const seq = ++this.requestSeq;
    const snapshot = this.deps.getSnapshot();
    const tab = snapshot.liveTabs.find((item) => item.tabId === tabId);
    if (!tab) {
      return;
    }
    const binding = snapshot.bindings.find(
      (item) => item.tabId === tabId && !item.orphaned,
    );
    const groupView = binding
      ? snapshot.groups.find((view) => view.group.id === binding.groupId)
      : undefined;
    let facts: ItemFacts | undefined;
    if (tab.itemID !== undefined) {
      facts = await this.getFacts(tab.itemID);
    }
    if (seq !== this.requestSeq || !anchor.isConnected || !this.previewEnabled()) {
      return;
    }
    const card = this.buildCard(tab, groupView, facts);
    this.card = card;
    this.doc.documentElement.appendChild(card);
    this.position(card, anchor);
    this.syncFrameKeyTargets();
    if (tab.kind !== "library") {
      this.startThumbnails(tabId, card);
    }
  }

  private buildCard(
    tab: WindowSnapshot["liveTabs"][number],
    groupView: WindowSnapshot["groups"][number] | undefined,
    facts: ItemFacts | undefined,
  ): HTMLElement {
    const doc = this.doc;
    const l10n = this.deps.l10n;
    const card = doc.createElement("div");
    card.id = "grouptab-tab-preview";
    card.className = "gt-tab-preview";
    card.setAttribute("data-gt-owner", "grouptab");
    card.setAttribute("role", "tooltip");

    if (tab.kind !== "library") {
      const thumb = doc.createElement("div");
      thumb.className = "gt-preview-thumb";
      // A visible canvas receives drawSnapshot() output directly: no PNG
      // encoding, data: URL, or <img> decode per refresh.
      const canvas = doc.createElement("canvas");
      canvas.className = "gt-preview-thumb-canvas";
      canvas.hidden = true;
      thumb.appendChild(canvas);
      const placeholder = doc.createElement("div");
      placeholder.className = "gt-preview-thumb-placeholder";
      placeholder.appendChild(
        createIcon(doc, tab.kind === "note" ? "note" : "file-text", 22),
      );
      const label = doc.createElement("span");
      label.className = "gt-preview-thumb-label";
      label.textContent = l10n.t("grouptab-preview-live");
      placeholder.appendChild(label);
      thumb.appendChild(placeholder);
      card.appendChild(thumb);
    }

    const body = doc.createElement("div");
    body.className = "gt-preview-body";

    const head = doc.createElement("div");
    head.className = "gt-preview-head";
    const kindIcon = doc.createElement("span");
    kindIcon.className = `gt-preview-kind gt-kind-${tab.kind}`;
    kindIcon.appendChild(
      createIcon(doc, tab.kind === "reader" ? "file-text" : tab.kind === "note" ? "note" : "library", 14),
    );
    head.appendChild(kindIcon);
    const title = doc.createElement("div");
    title.className = "gt-preview-title";
    title.textContent = tab.title || l10n.t("grouptab-tab-untitled");
    head.appendChild(title);
    body.appendChild(head);

    const meta = doc.createElement("div");
    meta.className = "gt-preview-badges";
    const kindBadge = doc.createElement("span");
    kindBadge.className = "gt-preview-badge";
    kindBadge.textContent = l10n.t(`grouptab-tab-type-${tab.kind}`);
    meta.appendChild(kindBadge);
    if (groupView) {
      const groupBadge = doc.createElement("span");
      groupBadge.className = "gt-preview-badge gt-preview-group";
      const dot = doc.createElement("span");
      dot.className = "gt-preview-dot";
      dot.style.background = GROUP_COLOR_HEX[groupView.group.color] ?? "#3b73d9";
      groupBadge.appendChild(dot);
      groupBadge.appendChild(
        doc.createTextNode(l10n.t("grouptab-preview-in-group", { name: groupView.group.name })),
      );
      meta.appendChild(groupBadge);
    }
    const readingQueue = this.deps.services.tryGet<ReadingLike>("readingQueue");
    if (tab.itemID !== undefined && readingQueue?.get) {
      let status: "to-read" | "reading" | "done" | undefined;
      try {
        status = readingQueue.get(tab.itemID);
      } catch {
        status = undefined;
      }
      if (status) {
        const readingBadge = doc.createElement("span");
        readingBadge.className = `gt-preview-badge gt-preview-reading gt-reading-status-${status}`;
        readingBadge.textContent = l10n.t("grouptab-preview-reading", {
          status: l10n.t(`grouptab-reading-${status}`),
        });
        meta.appendChild(readingBadge);
      }
    }
    body.appendChild(meta);

    if (facts) {
      const lines: string[] = [];
      if (facts.authors.length) {
        const authors =
          facts.authors.length > 6
            ? `${facts.authors.slice(0, 6).join(", ")} +${facts.authors.length - 6}`
            : facts.authors.join(", ");
        lines.push(authors);
      }
      const yearPub = [facts.year ? String(facts.year) : "", facts.publication ?? ""]
        .filter(Boolean)
        .join(" · ");
      if (yearPub) {
        lines.push(yearPub);
      }
      if (lines.length) {
        const detail = doc.createElement("div");
        detail.className = "gt-preview-detail";
        for (const line of lines) {
          const row = doc.createElement("div");
          row.className = "gt-preview-line";
          row.textContent = line;
          detail.appendChild(row);
        }
        body.appendChild(detail);
      }
      if (facts.tags.length) {
        const tags = doc.createElement("div");
        tags.className = "gt-preview-tags";
        for (const tag of facts.tags.slice(0, 8)) {
          const chip = doc.createElement("span");
          chip.className = "gt-preview-tag";
          chip.textContent = tag;
          tags.appendChild(chip);
        }
        if (facts.tags.length > 8) {
          const more = doc.createElement("span");
          more.className = "gt-preview-tag gt-preview-tag-more";
          more.textContent = `+${facts.tags.length - 8}`;
          tags.appendChild(more);
        }
        body.appendChild(tags);
      }
    } else if (tab.kind !== "library") {
      const empty = doc.createElement("div");
      empty.className = "gt-preview-detail gt-preview-muted";
      empty.textContent = l10n.t("grouptab-preview-no-details");
      body.appendChild(empty);
    }

    const footer = doc.createElement("div");
    footer.className = "gt-preview-footer";
    footer.textContent = l10n.t("grouptab-preview-hint");
    body.appendChild(footer);

    card.appendChild(body);
    return card;
  }

  // ---------------------------------------------------------- large preview

  private largeShortcutTokens(): string[] {
    try {
      return previewShortcutTokens(this.deps.stateStore.peek().core.ui.previewLargeKey);
    } catch {
      return ["tab"];
    }
  }

  private largeShortcutLabel(): string {
    try {
      return normalizePreviewShortcut(this.deps.stateStore.peek().core.ui.previewLargeKey);
    } catch {
      return "Tab";
    }
  }

  private isEditableTarget(target: EventTarget | null): boolean {
    try {
      const element = target as HTMLElement | null;
      if (!element) {
        return false;
      }
      const tag = String(element.tagName ?? "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") {
        return true;
      }
      return element.isContentEditable === true;
    } catch {
      return false;
    }
  }

  private handlePreviewKeyDown(event: KeyboardEvent): void {
    if (!this.card || !this.hoverTabId || !this.previewEnabled()) {
      return;
    }
    if (this.isEditableTarget(event.target)) {
      return;
    }
    const token = shortcutTokenForEvent(event);
    if (!token) {
      return;
    }
    const tokens = this.largeShortcutTokens();
    if (!tokens.includes(token)) {
      return;
    }
    this.pressedKeys.add(token);
    // Reserve every key of the configured chord while a preview is showing so
    // Tab does not move focus before the second key (e.g. Tab+A) is pressed.
    try {
      event.preventDefault();
      event.stopPropagation();
    } catch {
      // Ignore synthetic-event failures.
    }
    if (tokens.every((item) => this.pressedKeys.has(item)) && !this.largeCard) {
      this.openLargePreview();
    }
  }

  private handlePreviewKeyUp(event: KeyboardEvent): void {
    const token = shortcutTokenForEvent(event);
    if (!token) {
      return;
    }
    const wasHeld = this.pressedKeys.delete(token);
    if (
      this.largeCard &&
      (wasHeld || this.largeShortcutTokens().includes(token)) &&
      this.largeShortcutTokens().some((item) => !this.pressedKeys.has(item))
    ) {
      this.closeLargePreview();
    }
  }

  private handlePreviewBlur(): void {
    this.pressedKeys.clear();
    if (this.largeCard) {
      this.closeLargePreview();
    }
  }

  /**
   * Keyboard events in a focused reader/note iframe do not bubble to the
   * chrome window. Attach the same capture listeners to every contentWindow
   * that a tab exposes while the preview is visible, so holding Tab also works
   * while the cursor is in a PDF page.
   */
  private syncFrameKeyTargets(): void {
    if (!this.card || !this.hoverTabId) {
      return;
    }
    const frames = new Set<HTMLElement>();
    try {
      for (const tab of this.deps.getSnapshot().liveTabs) {
        const frame = this.findFrame(tab.tabId);
        if (frame) {
          frames.add(frame);
        }
      }
    } catch {
      // Ignore snapshot failures.
    }
    try {
      for (const frame of Array.from(this.doc.querySelectorAll("browser, iframe"))) {
        frames.add(frame as HTMLElement);
      }
    } catch {
      // Ignore query failures.
    }
    const windows = new Set<Window>();
    for (const frame of frames) {
      try {
        const contentWindow = (frame as any).contentWindow ?? (frame as any).contentDocument?.defaultView;
        if (contentWindow && contentWindow !== this.deps.win) {
          windows.add(contentWindow as Window);
        }
      } catch {
        // A frame without an accessible window is skipped.
      }
    }
    for (const [target, handlers] of [...this.frameKeyTargets]) {
      if (windows.has(target)) {
        continue;
      }
      try {
        target.removeEventListener("keydown", handlers.down, true);
        target.removeEventListener("keyup", handlers.up, true);
      } catch {
        // Ignore.
      }
      this.frameKeyTargets.delete(target);
    }
    for (const target of windows) {
      if (this.frameKeyTargets.has(target)) {
        continue;
      }
      const down = (event: Event) => this.handlePreviewKeyDown(event as KeyboardEvent);
      const up = (event: Event) => this.handlePreviewKeyUp(event as KeyboardEvent);
      try {
        target.addEventListener("keydown", down, true);
        target.addEventListener("keyup", up, true);
        this.frameKeyTargets.set(target, { down, up });
      } catch {
        // Ignore.
      }
    }
  }

  private clearFrameKeyTargets(): void {
    for (const [target, handlers] of this.frameKeyTargets) {
      try {
        target.removeEventListener("keydown", handlers.down, true);
        target.removeEventListener("keyup", handlers.up, true);
      } catch {
        // Ignore.
      }
    }
    this.frameKeyTargets.clear();
  }

  private openLargePreview(): void {
    if (this.largeCard || !this.card || !this.hoverTabId || !this.previewEnabled()) {
      return;
    }
    const tab = this.deps
      .getSnapshot()
      .liveTabs.find((item) => item.tabId === this.hoverTabId);
    if (!tab || tab.kind === "library") {
      return;
    }
    if (this.largeRetryTimer !== undefined) {
      clearTimeout(this.largeRetryTimer);
      this.largeRetryTimer = undefined;
    }
    const seq = ++this.largeSeq;
    const wrap = this.buildLargeCard(tab);
    this.largeCard = wrap;
    this.doc.documentElement.appendChild(wrap);
    if (this.largeSyncTimer === undefined) {
      // The focused frame can be replaced while the chord is held (reader
      // finishes loading, note re-render); keep frame key listeners current.
      this.largeSyncTimer = setInterval(() => {
        if (this.largeCard) {
          this.syncFrameKeyTargets();
        }
      }, 300);
    }
    // Pause the small loop while the big preview is held; it resumes on close.
    this.stopThumbnails();
    void this.captureLargePreview(tab.tabId, seq, wrap, 0);
  }

  private buildLargeCard(tab: WindowSnapshot["liveTabs"][number]): HTMLElement {
    const doc = this.doc;
    const l10n = this.deps.l10n;
    const wrap = doc.createElement("div");
    wrap.id = "grouptab-tab-preview-large";
    wrap.className = "gt-tab-preview-large";
    wrap.setAttribute("data-gt-owner", "grouptab");
    const card = doc.createElement("div");
    card.className = "gt-preview-large-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", tab.title || l10n.t("grouptab-tab-untitled"));
    const head = doc.createElement("div");
    head.className = "gt-preview-large-head";
    const icon = doc.createElement("span");
    icon.className = "gt-preview-large-kind";
    icon.appendChild(
      createIcon(doc, tab.kind === "note" ? "note" : "file-text", 14),
    );
    head.appendChild(icon);
    const title = doc.createElement("div");
    title.className = "gt-preview-large-title";
    title.textContent = tab.title || l10n.t("grouptab-tab-untitled");
    head.appendChild(title);
    const hint = doc.createElement("div");
    hint.className = "gt-preview-large-hint";
    hint.textContent = l10n.t("grouptab-preview-large-hint", {
      key: this.largeShortcutLabel(),
    });
    head.appendChild(hint);
    card.appendChild(head);

    const body = doc.createElement("div");
    body.className = "gt-preview-large-body";
    const canvas = doc.createElement("canvas");
    canvas.className = "gt-preview-large-canvas";
    canvas.hidden = true;
    body.appendChild(canvas);
    const placeholder = doc.createElement("div");
    placeholder.className = "gt-preview-large-placeholder";
    placeholder.textContent = l10n.t("grouptab-preview-large-loading");
    body.appendChild(placeholder);
    card.appendChild(body);
    wrap.appendChild(card);
    return wrap;
  }

  private async captureLargePreview(
    tabId: string,
    seq: number,
    wrap: HTMLElement,
    retry: number,
  ): Promise<void> {
    const alive = () => seq === this.largeSeq && this.largeCard === wrap;
    try {
      let frame = this.findFrame(tabId);
      if (!frame) {
        const liveTab = this.deps.getSnapshot().liveTabs.find((tab) => tab.tabId === tabId);
        const rawType = String((liveTab as any)?.rawType ?? "");
        const tabPort = this.deps.services.tryGet<TabPort>("tabPort");
        if (rawType.endsWith("-unloaded") && tabPort?.prepareTabPreview) {
          try {
            await tabPort.prepareTabPreview(this.deps.windowId, tabId);
          } catch {
            // Ignore.
          }
        }
        const started = Date.now();
        while (alive() && !frame && Date.now() - started < 2500) {
          frame = this.findFrame(tabId);
          if (!frame) {
            await new Promise((resolve) => setTimeout(resolve, 120));
          }
        }
      }
      if (!alive()) {
        return;
      }
      if (!frame) {
        this.setLargeUnavailable(wrap);
        this.scheduleLargeRetry(tabId, seq, wrap, retry);
        return;
      }
      const result = await this.captureUsableSnapshot(frame, "large", alive);
      if (!alive()) {
        this.closeSnapshot(result.snapshot);
        return;
      }
      const snapshot = result.snapshot;
      if (!snapshot) {
        this.setLargeUnavailable(wrap);
        this.scheduleLargeRetry(tabId, seq, wrap, retry);
        return;
      }
      const canvas = wrap.querySelector(".gt-preview-large-canvas") as HTMLCanvasElement | null;
      const placeholder = wrap.querySelector(
        ".gt-preview-large-placeholder",
      ) as HTMLElement | null;
      const width = Number(snapshot.width) || 0;
      const height = Number(snapshot.height) || 0;
      let ok = false;
      try {
        if (canvas && width > 0 && height > 0) {
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(snapshot, 0, 0, width, height);
            ok = true;
          }
        }
      } catch {
        ok = false;
      } finally {
        this.closeSnapshot(snapshot);
      }
      if (!alive()) {
        this.clearLargeCanvas(wrap);
        return;
      }
      if (!ok || !canvas) {
        this.setLargeUnavailable(wrap);
        this.scheduleLargeRetry(tabId, seq, wrap, retry);
        return;
      }
      this.sizeLargeCanvas(canvas, width, height);
      canvas.hidden = false;
      if (placeholder) {
        placeholder.hidden = true;
      }
      wrap.classList.add("gt-preview-large-ready");
      this.deps.logger.info("preview.large_shown", "Large preview shown", {
        tabId,
        width,
        height,
        retry,
      });
    } catch {
      if (alive()) {
        this.setLargeUnavailable(wrap);
        this.scheduleLargeRetry(tabId, seq, wrap, retry);
      }
    }
  }

  private scheduleLargeRetry(
    tabId: string,
    seq: number,
    wrap: HTMLElement,
    retry: number,
  ): void {
    if (retry >= 3 || this.largeRetryTimer !== undefined) {
      return;
    }
    this.largeRetryTimer = setTimeout(() => {
      this.largeRetryTimer = undefined;
      if (seq === this.largeSeq && this.largeCard === wrap) {
        void this.captureLargePreview(tabId, seq, wrap, retry + 1);
      }
    }, 900);
  }

  private setLargeUnavailable(wrap: HTMLElement): void {
    const placeholder = wrap.querySelector(".gt-preview-large-placeholder") as
      | HTMLElement
      | null;
    if (placeholder) {
      placeholder.hidden = false;
      placeholder.textContent = this.deps.l10n.t("grouptab-preview-large-unavailable");
    }
    const canvas = wrap.querySelector(".gt-preview-large-canvas") as HTMLCanvasElement | null;
    if (canvas) {
      canvas.hidden = true;
      this.clearLargeCanvas(wrap);
    }
  }

  private sizeLargeCanvas(canvas: HTMLCanvasElement, width: number, height: number): void {
    const win = this.deps.win as any;
    const viewportW = Number(win.innerWidth ?? 1200);
    const viewportH = Number(win.innerHeight ?? 800);
    const maxW = Math.max(320, Math.min(1200, viewportW - 64));
    const maxH = Math.max(220, viewportH - 120);
    const ratio = Math.min(1, maxW / width, maxH / height);
    canvas.style.width = `${Math.max(1, Math.round(width * ratio))}px`;
    canvas.style.height = `${Math.max(1, Math.round(height * ratio))}px`;
  }

  private clearLargeCanvas(wrap: HTMLElement): void {
    const canvas = wrap.querySelector(".gt-preview-large-canvas") as HTMLCanvasElement | null;
    if (!canvas) {
      return;
    }
    try {
      canvas.width = 0;
      canvas.height = 0;
      canvas.style.width = "";
      canvas.style.height = "";
    } catch {
      // Ignore.
    }
  }

  private closeLargePreview(resumeSmall = true): void {
    if (this.largeRetryTimer !== undefined) {
      clearTimeout(this.largeRetryTimer);
      this.largeRetryTimer = undefined;
    }
    if (this.largeSyncTimer !== undefined) {
      clearInterval(this.largeSyncTimer);
      this.largeSyncTimer = undefined;
    }
    const card = this.largeCard;
    if (!card) {
      return;
    }
    // Invalidate any in-flight capture; it will close its snapshot without
    // touching the DOM once it resumes.
    this.largeSeq += 1;
    this.largeCard = null;
    this.clearLargeCanvas(card);
    try {
      card.remove();
    } catch {
      // Ignore.
    }
    if (
      resumeSmall &&
      this.card &&
      this.card.isConnected &&
      this.hoverTabId &&
      this.previewEnabled()
    ) {
      this.startThumbnails(this.hoverTabId, this.card);
    }
  }

  // ------------------------------------------------------------- live thumbnail

  private findFrame(tabId: string): HTMLElement | null {
    const container = this.doc.getElementById(tabId) as HTMLElement | null;
    if (!container) {
      return null;
    }
    const search = (root: any, depth: number): HTMLElement | null => {
      if (!root || depth > 5) {
        return null;
      }
      try {
        const direct = root.querySelector?.(
          "browser.reader, browser, iframe#editor-view, iframe",
        ) as HTMLElement | null;
        if (direct) {
          return direct;
        }
        for (const el of Array.from(root.querySelectorAll?.("*") ?? []) as any[]) {
          if (el.shadowRoot) {
            const found = search(el.shadowRoot, depth + 1);
            if (found) {
              return found;
            }
          }
        }
      } catch {
        // Cross-compartment access failed; try next candidate.
      }
      return null;
    };
    const ownShadow = (container as any).shadowRoot;
    if (ownShadow) {
      const found = search(ownShadow, 0);
      if (found) {
        return found;
      }
    }
    return search(container, 0);
  }

  private async captureSnapshot(
    frame: HTMLElement,
    mode: "small" | "large" = "small",
  ): Promise<any | null> {
    let bc: any;
    try {
      bc = (frame as any).browsingContext ?? (frame as any).contentWindow?.browsingContext;
    } catch {
      bc = undefined;
    }
    const wg = bc?.currentWindowGlobal;
    if (!wg || typeof wg.drawSnapshot !== "function") {
      return null;
    }
    let width = 0;
    let height = 0;
    try {
      const contentWindow = (frame as any).contentWindow;
      width = Number(contentWindow?.innerWidth) || 0;
      height = Number(contentWindow?.innerHeight) || 0;
    } catch {
      width = 0;
      height = 0;
    }
    if (!width || !height) {
      width = 1000;
      height = 700;
    }
    let scale: number;
    if (mode === "large") {
      // High-resolution capture for the held large preview: enough pixels for
      // a clear full-window view, capped at 1400px wide / ~4MP to keep the
      // transient bitmap bounded. The snapshot is freed on key release.
      const maxPixels = 4_000_000;
      const byWidth = 1400 / width;
      const byPixels = Math.sqrt(maxPixels / Math.max(1, width * height));
      scale = Math.max(0.75, Math.min(2, byWidth, byPixels));
    } else {
      scale = Math.min(0.5, 420 / width);
    }
    const rect = new (this.deps.win as any).DOMRect(0, 0, width, height);
    try {
      return await wg.drawSnapshot(rect, scale, "rgb(255, 255, 255)");
    } catch {
      return null;
    }
  }

  /**
   * drawSnapshot() can return a blank white canvas for a reader that has not
   * painted yet (for example a background tab with an inactive docShell, or a
   * freshly woken tab before its PDF page arrives). Treat that as a failed
   * attempt instead of showing a blank thumbnail, activate the docShell and
   * retry briefly.
   */
  private snapshotHasContent(snapshot: any): boolean {
    try {
      if (!snapshot || Number(snapshot.width) <= 0 || Number(snapshot.height) <= 0) {
        return false;
      }
      const probe = this.doc.createElement("canvas");
      probe.width = 48;
      probe.height = 48;
      const ctx = probe.getContext("2d", { willReadFrequently: true } as any) as
        | CanvasRenderingContext2D
        | null;
      if (!ctx) {
        return true;
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, probe.width, probe.height);
      ctx.drawImage(snapshot, 0, 0, probe.width, probe.height);
      const data = ctx.getImageData(0, 0, probe.width, probe.height).data;
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (
          (data[i] ?? 255) < 248 ||
          (data[i + 1] ?? 255) < 248 ||
          (data[i + 2] ?? 255) < 248
        ) {
          dark += 1;
        }
      }
      probe.width = 0;
      probe.height = 0;
      return dark >= 8;
    } catch {
      // If sampling is unavailable, don't reject a real snapshot.
      return true;
    }
  }

  private closeSnapshot(snapshot: any): void {
    try {
      snapshot?.close?.();
    } catch {
      // Ignore.
    }
  }

  private async captureUsableSnapshot(
    frame: HTMLElement,
    mode: "small" | "large",
    isAlive: () => boolean,
  ): Promise<{ snapshot: any | null; blank: boolean }> {
    const attempts = mode === "large" ? 3 : 2;
    let sawBlank = false;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (!isAlive()) {
        return { snapshot: null, blank: sawBlank };
      }
      try {
        // Background tabs have an inactive docShell; activating it lets Gecko
        // paint the reader so drawSnapshot() returns real content.
        (frame as any).docShellIsActive = true;
      } catch {
        // Ignore; drawSnapshot() may still work.
      }
      let snapshot: any | null = null;
      try {
        snapshot = await this.captureSnapshot(frame, mode);
      } catch {
        snapshot = null;
      }
      if (!isAlive()) {
        this.closeSnapshot(snapshot);
        return { snapshot: null, blank: sawBlank };
      }
      if (snapshot && this.snapshotHasContent(snapshot)) {
        return { snapshot, blank: false };
      }
      if (snapshot && Number(snapshot.width) > 0) {
        sawBlank = true;
      }
      this.closeSnapshot(snapshot);
      if (attempt + 1 < attempts) {
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }
    return { snapshot: null, blank: sawBlank };
  }

  private startThumbnails(tabId: string, card: HTMLElement): void {
    this.stopThumbnails();
    const seq = ++this.thumbSeq;
    let running = false;
    let blankStreak = 0;
    const run = async (): Promise<void> => {
      if (seq !== this.thumbSeq || this.card !== card || !card.isConnected) {
        return;
      }
      // Never capture a tab that isn't being previewed right now (or while the
      // window's document is hidden).
      if (this.hoverTabId !== tabId) {
        return;
      }
      if (this.doc.hidden) {
        return;
      }
      const label = card.querySelector(".gt-preview-thumb-label") as HTMLElement | null;
      let frame = this.findFrame(tabId);
      if (!frame) {
        // Zotero 10 unloads less-recently-used reader/note tabs to save memory
        // ("reader-unloaded"); their tab-content is empty until selected. Wake
        // just this tab in the background for the hover preview. It is left
        // loaded afterwards (Zotero's own LRU unload manages it) — unloading
        // here would rebuild the tab DOM under the pointer and make the
        // preview flicker in a loop.
        const liveTab = this.deps.getSnapshot().liveTabs.find((item) => item.tabId === tabId);
        const rawType = String((liveTab as any)?.rawType ?? "");
        const tabPort = this.deps.services.tryGet<TabPort>("tabPort");
        if (rawType.endsWith("-unloaded") && tabPort?.prepareTabPreview) {
          if (label) {
            label.textContent = this.deps.l10n.t("grouptab-preview-loading");
          }
          let woken = false;
          try {
            woken = await tabPort.prepareTabPreview(this.deps.windowId, tabId);
          } catch {
            woken = false;
          }
          if (seq !== this.thumbSeq || this.card !== card || !card.isConnected) {
            return;
          }
          if (woken) {
            frame = await this.waitForFrame(tabId, 2500, seq);
            if (frame) {
              try {
                // Background tabs have an inactive docShell; activating it lets
                // Gecko paint the freshly created reader for drawSnapshot().
                (frame as any).docShellIsActive = true;
              } catch {
                // Ignore; drawSnapshot() may still work.
              }
            }
          }
          if (seq !== this.thumbSeq || this.card !== card) {
            return;
          }
        }
      }
      // Cover frames that appeared after the card was built (for example a
      // reader woken for this thumbnail) with the large-preview key listeners.
      this.syncFrameKeyTargets();
      const alive = () =>
        seq === this.thumbSeq &&
        this.card === card &&
        card.isConnected &&
        this.hoverTabId === tabId &&
        !this.doc.hidden;
      let snapshot: any | null = null;
      let blank = false;
      if (frame) {
        const result = await this.captureUsableSnapshot(frame, "small", alive);
        snapshot = result.snapshot;
        blank = result.blank;
      }
      // The hover may have ended while drawSnapshot() was awaiting; drop the
      // result without painting or retaining it.
      if (!alive()) {
        this.closeSnapshot(snapshot);
        return;
      }
      const canvas = card.querySelector(".gt-preview-thumb-canvas") as HTMLCanvasElement | null;
      const placeholder = card.querySelector(".gt-preview-thumb-placeholder") as HTMLElement | null;
      let drawn = false;
      if (snapshot && canvas) {
        try {
          const sourceWidth = Number(snapshot.width) || 0;
          const sourceHeight = Number(snapshot.height) || 0;
          if (sourceWidth > 0 && sourceHeight > 0) {
            if (canvas.width !== THUMB_WIDTH) {
              canvas.width = THUMB_WIDTH;
            }
            if (canvas.height !== THUMB_HEIGHT) {
              canvas.height = THUMB_HEIGHT;
            }
            // Cover-crop, aligned to the top, inside a small fixed-size canvas
            // (same framing the previous <img> got from object-fit: cover).
            const targetAspect = THUMB_WIDTH / THUMB_HEIGHT;
            let sx = 0;
            let sy = 0;
            let sw = sourceWidth;
            let sh = sourceHeight;
            if (sourceWidth / sourceHeight > targetAspect) {
              sw = sourceHeight * targetAspect;
              sx = (sourceWidth - sw) / 2;
            } else {
              sh = sourceWidth / targetAspect;
            }
            const ctx = canvas.getContext("2d");
            if (ctx) {
              ctx.clearRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT);
              ctx.drawImage(
                snapshot,
                sx,
                sy,
                sw,
                sh,
                0,
                0,
                THUMB_WIDTH,
                THUMB_HEIGHT,
              );
              drawn = true;
            }
          }
        } catch {
          drawn = false;
        } finally {
          try {
            snapshot.close?.();
          } catch {
            // Ignore.
          }
        }
      }
      if (seq !== this.thumbSeq || this.card !== card) {
        return;
      }
      if (drawn && canvas) {
        blankStreak = 0;
        canvas.hidden = false;
        if (placeholder) {
          placeholder.hidden = true;
        }
        card.classList.add("gt-preview-has-thumb");
      } else {
        if (blank) {
          blankStreak += 1;
        } else {
          blankStreak = 0;
        }
        if (canvas) {
          canvas.hidden = true;
          canvas.width = 0;
          canvas.height = 0;
        }
        if (placeholder) {
          placeholder.hidden = false;
        }
        if (label) {
          label.textContent =
            blank && blankStreak < 4
              ? this.deps.l10n.t("grouptab-preview-loading")
              : this.deps.l10n.t("grouptab-preview-unavailable");
        }
      }
    };
    const tick = (): void => {
      if (running) {
        return;
      }
      running = true;
      void run().finally(() => {
        running = false;
      });
    };
    tick();
    this.thumbTimer = setInterval(tick, THUMB_REFRESH_MS);
  }

  /** Wait briefly for the freshly woken tab to create its reader/note frame. */
  private async waitForFrame(
    tabId: string,
    timeoutMs: number,
    seq: number,
  ): Promise<HTMLElement | null> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (seq !== this.thumbSeq) {
        return null;
      }
      const frame = this.findFrame(tabId);
      if (frame) {
        return frame;
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    return null;
  }

  private stopThumbnails(): void {
    this.thumbSeq += 1;
    if (this.thumbTimer !== undefined) {
      clearInterval(this.thumbTimer);
      this.thumbTimer = undefined;
    }
  }

  /** Release the visible canvas bitmap as soon as the pointer leaves. */
  private clearThumbCanvas(card: HTMLElement | null): void {
    if (!card) {
      return;
    }
    const canvas = card.querySelector(".gt-preview-thumb-canvas") as HTMLCanvasElement | null;
    if (!canvas) {
      return;
    }
    try {
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      // Ignore.
    }
  }

  private position(card: HTMLElement, anchor: HTMLElement): void {
    const win = this.deps.win as any;
    const rect = anchor.getBoundingClientRect();
    const viewportW = Number(win.innerWidth ?? 1200);
    const viewportH = Number(win.innerHeight ?? 800);
    const cardH = card.offsetHeight || 320;
    const cardW = card.offsetWidth || CARD_WIDTH;
    const isNative = anchor.classList.contains("tab");
    let left: number;
    let top: number;
    if (isNative) {
      left = rect.left;
      top = rect.bottom + 8;
      if (top + cardH > viewportH - 8) {
        top = Math.max(8, rect.top - cardH - 8);
      }
    } else {
      const dock = this.doc.documentElement.getAttribute("data-gt-dock") ?? "right";
      if (dock === "left") {
        left = rect.right + 10;
        top = rect.top - 4;
      } else if (dock === "bottom") {
        left = rect.left;
        top = rect.top - cardH - 8;
      } else {
        left = rect.left - cardW - 10;
        top = rect.top - 4;
      }
    }
    left = Math.max(8, Math.min(left, viewportW - cardW - 8));
    top = Math.max(8, Math.min(top, viewportH - cardH - 8));
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }
}
