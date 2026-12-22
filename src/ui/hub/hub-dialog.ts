import type { CommandResult, L10n, SlotContribution, SlotContent } from "../../kernel/contracts";
import type { ScopedLogger } from "../../kernel/logger";
import type { Registry } from "../../kernel/registry";
import type { ServiceContainer } from "../../kernel/services";
import type { WindowSnapshot } from "../../core/domain/types";
import { BRAND_ICON_DATA_URL } from "../brand";
import { createIcon } from "../icons";

export interface HubDialogDeps {
  win: Window;
  windowId: string;
  l10n: L10n;
  registry: Registry;
  logger: ScopedLogger;
  services: ServiceContainer;
  getSnapshot(): WindowSnapshot;
  execute(commandId: string, args?: unknown): Promise<CommandResult>;
}

interface RenderedPanel {
  dispose?: () => void;
}

/**
 * Modal "tools" dialog that hosts feature panels contributed to the
 * `hub.panels` slot. The sidebar stays focused on tabs and groups while any
 * feature can add its own tab here through a slot contribution.
 */
export class HubDialog {
  private readonly deps: HubDialogDeps;
  private readonly doc: Document;
  private overlay: HTMLElement | null = null;
  private navEl: HTMLElement | null = null;
  private contentEl: HTMLElement | null = null;
  private activeId: string | null = null;
  private lastId: string | null = null;
  private panel: RenderedPanel | null = null;
  private onKeyDown: ((event: KeyboardEvent) => void) | null = null;

  constructor(deps: HubDialogDeps) {
    this.deps = deps;
    this.doc = deps.win.document;
  }

  isOpen(): boolean {
    return Boolean(this.overlay);
  }

  open(tabId?: string): void {
    if (!this.overlay) {
      this.build();
    }
    if (tabId) {
      this.activeId = tabId;
    } else if (!this.activeId) {
      this.activeId = this.lastId;
    }
    this.render();
  }

  close(): void {
    this.disposePanel();
    if (this.onKeyDown) {
      try {
        this.doc.removeEventListener("keydown", this.onKeyDown, true);
      } catch {
        // Ignore.
      }
      this.onKeyDown = null;
    }
    this.overlay?.remove();
    this.overlay = null;
    this.navEl = null;
    this.contentEl = null;
  }

  /** Re-renders tabs and the active panel; called after feature actions. */
  refresh(): void {
    if (!this.overlay) {
      return;
    }
    this.render();
  }

  dispose(): void {
    this.close();
  }

  // ---------------------------------------------------------------- internal

  private build(): void {
    const doc = this.doc;
    const overlay = doc.createElement("div");
    overlay.id = "grouptab-hub";
    overlay.className = "gt-hub-backdrop";
    overlay.setAttribute("data-gt-owner", "grouptab");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");

    const dialog = doc.createElement("div");
    dialog.className = "gt-hub";

    const header = doc.createElement("header");
    header.className = "gt-hub-header";
    const titleWrap = doc.createElement("div");
    titleWrap.className = "gt-hub-title-wrap";
    const brandIcon = doc.createElement("img");
    brandIcon.className = "gt-hub-brand-icon";
    brandIcon.src = BRAND_ICON_DATA_URL;
    brandIcon.alt = "";
    titleWrap.appendChild(brandIcon);
    const title = doc.createElement("span");
    title.className = "gt-hub-title";
    title.textContent = this.deps.l10n.t("grouptab-hub-title");
    titleWrap.appendChild(title);
    header.appendChild(titleWrap);

    const closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "gt-icon-btn gt-hub-close";
    const closeTitle = this.deps.l10n.t("grouptab-hub-close");
    closeBtn.title = closeTitle;
    closeBtn.setAttribute("aria-label", closeTitle);
    closeBtn.appendChild(createIcon(doc, "x", 16));
    closeBtn.addEventListener("click", () => this.close());
    header.appendChild(closeBtn);
    dialog.appendChild(header);

    const body = doc.createElement("div");
    body.className = "gt-hub-body";
    const nav = doc.createElement("nav");
    nav.className = "gt-hub-nav";
    const content = doc.createElement("div");
    content.className = "gt-hub-content";
    body.appendChild(nav);
    body.appendChild(content);
    dialog.appendChild(body);
    overlay.appendChild(dialog);
    this.doc.documentElement.appendChild(overlay);

    overlay.addEventListener("mousedown", (event) => {
      if (event.target === overlay) {
        this.close();
      }
    });
    this.onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.close();
      }
    };
    this.doc.addEventListener("keydown", this.onKeyDown, true);

    this.overlay = overlay;
    this.navEl = nav;
    this.contentEl = content;
  }

  private getContributions(): Array<{ contribution: SlotContribution; owner: string }> {
    const contributions = this.deps.registry.slots("hub.panels");
    return contributions.map((item) => ({
      contribution: item as SlotContribution,
      owner: item.owner,
    }));
  }

  private panelContext(): Record<string, unknown> {
    return {
      document: this.doc,
      windowId: this.deps.windowId,
      l10n: this.deps.l10n,
      services: this.deps.services,
      snapshot: this.deps.getSnapshot(),
      execute: (id: string, args?: Record<string, unknown>) =>
        this.deps.execute(id, { windowId: this.deps.windowId, ...(args ?? {}) }),
      refresh: () => this.refresh(),
      close: () => this.close(),
    };
  }

  private render(): void {
    if (!this.navEl || !this.contentEl) {
      return;
    }
    const nav = this.navEl;
    const content = this.contentEl;
    this.disposePanel();
    while (nav.firstChild) {
      nav.removeChild(nav.firstChild);
    }

    const ctx = this.panelContext();
    const entries = this.getContributions().filter(({ contribution }) => {
      try {
        return !contribution.when || contribution.when(ctx);
      } catch (error) {
        this.deps.logger.warn("hub.when_failed", String(error), {
          contributionId: contribution.id,
        });
        return false;
      }
    });

    if (!entries.length) {
      while (content.firstChild) {
        content.removeChild(content.firstChild);
      }
      const empty = this.doc.createElement("div");
      empty.className = "gt-hub-empty";
      empty.textContent = this.deps.l10n.t("grouptab-hub-empty");
      content.appendChild(empty);
      this.activeId = null;
      return;
    }

    const requested = this.activeId;
    const matched = requested
      ? entries.find(
          ({ contribution }) =>
            contribution.id === requested ||
            contribution.id.startsWith(`${requested}.`) ||
            requested.startsWith(`${contribution.id}.`) ||
            requested.startsWith(contribution.id),
        )
      : undefined;
    const active = matched ? matched.contribution.id : entries[0]!.contribution.id;
    this.activeId = active;
    this.lastId = active;

    for (const { contribution, owner } of entries) {
      const button = this.doc.createElement("button");
      button.type = "button";
      button.className = `gt-hub-tab${contribution.id === active ? " gt-active" : ""}`;
      button.setAttribute("data-hub-tab", contribution.id);
      button.setAttribute("data-gt-owner", owner);
      button.setAttribute("title", this.tabTitle(contribution));
      button.appendChild(createIcon(this.doc, contribution.icon ?? "dot", 15));
      const label = this.doc.createElement("span");
      label.className = "gt-hub-tab-label";
      label.textContent = this.tabTitle(contribution);
      button.appendChild(label);
      button.addEventListener("click", () => {
        this.activeId = contribution.id;
        this.render();
      });
      nav.appendChild(button);
    }

    while (content.firstChild) {
      content.removeChild(content.firstChild);
    }
    const entry = entries.find(({ contribution }) => contribution.id === active);
    if (!entry) {
      return;
    }
    const wrapper = this.doc.createElement("div");
    wrapper.className = "gt-hub-panel";
    wrapper.setAttribute("data-hub-panel", entry.contribution.id);
    wrapper.setAttribute("data-gt-owner", entry.owner);
    let rendered: SlotContent;
    try {
      rendered = entry.contribution.render(ctx);
    } catch (error) {
      this.deps.logger.error("hub.render_failed", String(error), {
        contributionId: entry.contribution.id,
      });
      const failed = this.doc.createElement("div");
      failed.className = "gt-hub-empty";
      failed.textContent = this.deps.l10n.t("grouptab-hub-empty");
      wrapper.appendChild(failed);
      content.appendChild(wrapper);
      return;
    }
    if (rendered === null || rendered === undefined || rendered === "") {
      const empty = this.doc.createElement("div");
      empty.className = "gt-hub-empty";
      empty.textContent = this.deps.l10n.t("grouptab-hub-empty");
      wrapper.appendChild(empty);
    } else if (typeof rendered === "string") {
      const text = this.doc.createElement("div");
      text.className = "gt-hub-text";
      text.textContent = rendered;
      wrapper.appendChild(text);
    } else if ("nodeType" in rendered) {
      this.attachNode(rendered as Node, wrapper);
    } else if ("node" in rendered) {
      this.attachNode(rendered.node, wrapper);
      if (typeof rendered.dispose === "function") {
        this.panel = { dispose: rendered.dispose };
      }
    }
    content.appendChild(wrapper);
  }

  private attachNode(node: Node, wrapper: HTMLElement): void {
    // Feature panels are authored as <details> sections for the old sidebar;
    // inside the hub they are shown expanded with their summary hidden.
    const element = node as HTMLElement;
    if (element && element.nodeType === 1 && element.tagName.toLowerCase() === "details") {
      element.setAttribute("open", "open");
      element.classList.add("gt-hub-details");
      try {
        (node as HTMLDetailsElement).open = true;
      } catch {
        // Attribute fallback above is enough.
      }
    }
    wrapper.appendChild(node);
  }

  private tabTitle(contribution: SlotContribution): string {
    if (contribution.title) {
      return this.deps.l10n.t(contribution.title);
    }
    return contribution.id;
  }

  private disposePanel(): void {
    if (this.panel?.dispose) {
      try {
        this.panel.dispose();
      } catch {
        // Ignore.
      }
    }
    this.panel = null;
  }
}
