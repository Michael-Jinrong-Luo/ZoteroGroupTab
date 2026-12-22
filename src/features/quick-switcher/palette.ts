import type { PaletteItem, PaletteService } from "../../core/palette";
import type { L10n } from "../../kernel/contracts";
import type { ScopedLogger } from "../../kernel/logger";

export interface PaletteControllerDeps {
  win: Window;
  windowId: string;
  l10n: L10n;
  service: PaletteService;
  logger: ScopedLogger;
}

/**
 * Per-window command palette overlay. Owns its DOM, input handling and
 * keyboard navigation; all actions are delegated to PaletteItems (which run
 * through commands / the command bus).
 */
export class PaletteController {
  private readonly deps: PaletteControllerDeps;
  private readonly doc: Document;
  private backdrop: HTMLElement | undefined;
  private input: HTMLInputElement | undefined;
  private list: HTMLElement | undefined;
  private items: PaletteItem[] = [];
  private activeIndex = 0;
  private searchToken = 0;
  private opened = false;

  constructor(deps: PaletteControllerDeps) {
    this.deps = deps;
    this.doc = deps.win.document;
  }

  isOpen(): boolean {
    return this.opened;
  }

  open(): void {
    if (this.opened) {
      this.input?.focus();
      return;
    }
    this.opened = true;
    this.buildDom();
    this.deps.logger.info("palette.opened", "Command palette opened", {
      windowId: this.deps.windowId,
    });
    void this.runSearch("");
    this.input?.focus();
  }

  close(): void {
    if (!this.opened) {
      return;
    }
    this.opened = false;
    this.searchToken += 1;
    try {
      this.input?.removeEventListener("keydown", this.onKeyDown);
    } catch {
      // Ignore.
    }
    try {
      this.backdrop?.remove();
    } catch {
      // Ignore.
    }
    this.backdrop = undefined;
    this.input = undefined;
    this.list = undefined;
    this.items = [];
    this.activeIndex = 0;
    this.deps.logger.info("palette.closed", "Command palette closed", {
      windowId: this.deps.windowId,
    });
  }

  dispose(): void {
    this.close();
  }

  private buildDom(): void {
    const doc = this.doc;
    const { l10n, windowId } = this.deps;
    const backdrop = doc.createElement("div");
    backdrop.className = "gt-palette-backdrop";
    backdrop.setAttribute("data-gt-owner", "grouptab");
    backdrop.setAttribute("data-gt-palette", windowId);

    const panel = doc.createElement("div");
    panel.className = "gt-palette";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");

    const input = doc.createElement("input");
    input.type = "text";
    input.className = "gt-palette-input";
    input.placeholder = l10n.t("grouptab-palette-placeholder");
    input.setAttribute("data-gt-palette-input", "");

    const list = doc.createElement("div");
    list.className = "gt-palette-list";
    list.setAttribute("data-gt-palette-list", "");

    const hint = doc.createElement("div");
    hint.className = "gt-palette-hint";
    hint.textContent = l10n.t("grouptab-palette-hint");

    panel.appendChild(input);
    panel.appendChild(list);
    panel.appendChild(hint);
    backdrop.appendChild(panel);

    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) {
        this.close();
      }
    });
    input.addEventListener("input", () => {
      void this.runSearch(input.value);
    });
    input.addEventListener("keydown", this.onKeyDown);

    (doc.body ?? doc.documentElement).appendChild(backdrop);
    this.backdrop = backdrop;
    this.input = input;
    this.list = list;
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.opened) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.close();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      this.move(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      this.move(-1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      void this.runItem(this.activeIndex);
    }
  };

  private async runSearch(query: string): Promise<void> {
    const token = ++this.searchToken;
    let items: PaletteItem[] = [];
    try {
      items = await this.deps.service.search(query, { windowId: this.deps.windowId });
    } catch (error) {
      this.deps.logger.warn("palette.search_failed", "Palette search failed", {
        windowId: this.deps.windowId,
        error: String(error),
      });
    }
    if (token !== this.searchToken || !this.opened) {
      return;
    }
    this.items = items;
    this.activeIndex = 0;
    this.renderList();
  }

  private renderList(): void {
    const list = this.list;
    if (!list) {
      return;
    }
    const doc = this.doc;
    const { l10n } = this.deps;
    while (list.firstChild) {
      list.removeChild(list.firstChild);
    }
    if (!this.items.length) {
      const empty = doc.createElement("div");
      empty.className = "gt-palette-empty";
      empty.textContent = l10n.t("grouptab-palette-empty");
      list.appendChild(empty);
      return;
    }
    this.items.forEach((item, index) => {
      const row = doc.createElement("button");
      row.type = "button";
      row.className = `gt-palette-item${index === this.activeIndex ? " gt-active" : ""}`;
      row.setAttribute("data-palette-index", String(index));
      row.setAttribute("data-palette-kind", item.kind);

      const kind = doc.createElement("span");
      kind.className = "gt-palette-kind";
      const key = `grouptab-palette-kind-${item.kind}`;
      const translated = l10n.t(key);
      kind.textContent = translated === key ? item.kind : translated;

      const main = doc.createElement("span");
      main.className = "gt-palette-main";
      const title = doc.createElement("span");
      title.className = "gt-palette-title";
      title.textContent = item.title;
      main.appendChild(title);
      if (item.subtitle) {
        const subtitle = doc.createElement("span");
        subtitle.className = "gt-palette-subtitle";
        subtitle.textContent = item.subtitle;
        main.appendChild(subtitle);
      }
      row.appendChild(kind);
      row.appendChild(main);
      row.addEventListener("mousemove", () => {
        if (this.activeIndex !== index) {
          this.activeIndex = index;
          this.updateActive();
        }
      });
      row.addEventListener("click", () => {
        void this.runItem(index);
      });
      list.appendChild(row);
    });
  }

  private updateActive(): void {
    const list = this.list;
    if (!list) {
      return;
    }
    Array.from(list.children).forEach((child, index) => {
      (child as HTMLElement).classList?.toggle("gt-active", index === this.activeIndex);
    });
  }

  private move(delta: number): void {
    if (!this.items.length) {
      return;
    }
    this.activeIndex = (this.activeIndex + delta + this.items.length) % this.items.length;
    this.updateActive();
  }

  private async runItem(index: number): Promise<void> {
    const item = this.items[index];
    if (!item) {
      return;
    }
    this.close();
    this.deps.logger.info("palette.selected", "Palette item selected", {
      windowId: this.deps.windowId,
      itemId: item.id,
      kind: item.kind,
    });
    try {
      await item.run();
    } catch (error) {
      this.deps.logger.warn("palette.run_failed", "Palette item failed", {
        itemId: item.id,
        error: String(error),
      });
    }
  }
}
