import type {
  CommandResult,
  CommandRunContext,
  L10n,
  MenuSurface,
} from "../../kernel/contracts";
import type { ScopedLogger } from "../../kernel/logger";
import type { Registry } from "../../kernel/registry";

export interface ContextMenuDeps {
  doc: Document;
  registry: Registry;
  l10n: L10n;
  logger: ScopedLogger;
  execute(commandId: string, args?: unknown): Promise<CommandResult>;
  buildCommandContext(): CommandRunContext;
}

/** One dynamically-built menu entry (used by hosts that list runtime data). */
export interface MenuActionItem {
  id: string;
  label: string;
  /** Click callback; receives the click so entries can read Alt+click etc. */
  onSelect(event?: MouseEvent): void;
  /** Optional right-click callback (e.g. open the group context menu). */
  onContextMenu?(event: MouseEvent): void;
  color?: string;
  meta?: string;
  disabled?: boolean;
  danger?: boolean;
  separatorBefore?: boolean;
}

/**
 * Lightweight HTML context menu for group chips, panel group headers and tab
 * items. Registry items come from `menus` contributions so features add
 * entries without touching the menu implementation; `openActions` is the open
 * window for menus whose entries are computed at runtime (for example the
 * collapsed-group overflow chooser).
 */
export class ContextMenuController {
  private readonly deps: ContextMenuDeps;
  private element: HTMLElement | null = null;
  private cleanup: Array<() => void> = [];

  constructor(deps: ContextMenuDeps) {
    this.deps = deps;
  }

  isOpen(): boolean {
    return Boolean(this.element);
  }

  open(surface: MenuSurface, context: Record<string, any>, x: number, y: number): void {
    this.close();
    const cmdCtx = this.deps.buildCommandContext();
    const items = this.deps.registry
      .menus(surface)
      .filter((item) => {
        try {
          return !item.when || item.when(context, cmdCtx);
        } catch (error) {
          this.deps.logger.warn("menu.when_failed", String(error), { menuId: item.id });
          return false;
        }
      });
    if (!items.length) {
      return;
    }

    const doc = this.deps.doc;
    const menu = this.createMenu();
    let first = true;
    for (const item of items) {
      if (!first && item.separatorBefore) {
        menu.appendChild(this.createSeparator());
      }
      first = false;
      const button = doc.createElement("button");
      button.type = "button";
      button.className = `gt-menu-item${item.danger ? " gt-danger" : ""}`;
      button.setAttribute("role", "menuitem");
      button.setAttribute("data-menu-id", item.id);
      button.textContent = this.deps.l10n.t(item.label);
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const extra =
          typeof item.args === "function" ? item.args(context) : (item.args ?? {});
        const args: Record<string, unknown> = {
          ...(context.windowId ? { windowId: context.windowId } : {}),
          ...(context.groupId ? { groupId: context.groupId } : {}),
          ...(context.tabId ? { tabId: context.tabId } : {}),
          ...(extra ?? {}),
        };
        this.close();
        void this.deps.execute(item.commandId, args);
      });
      menu.appendChild(button);
    }

    this.mount(menu, x, y);
  }

  /**
   * Open a menu from a runtime-generated action list. Entries are plain
   * already-localized labels; selecting one closes the menu and runs its
   * callback. Used for the "more collapsed groups" chooser.
   */
  openActions(items: MenuActionItem[], x: number, y: number): void {
    this.close();
    if (!items.length) {
      return;
    }
    const doc = this.deps.doc;
    const menu = this.createMenu();
    let first = true;
    for (const item of items) {
      if (!first && item.separatorBefore) {
        menu.appendChild(this.createSeparator());
      }
      first = false;
      const button = doc.createElement("button");
      button.type = "button";
      button.className = `gt-menu-item${item.danger ? " gt-danger" : ""}`;
      button.setAttribute("role", "menuitem");
      button.setAttribute("data-menu-id", item.id);
      if (item.disabled) {
        button.disabled = true;
      }
      if (item.color) {
        const dot = doc.createElement("span");
        dot.className = "gt-menu-dot";
        dot.style.background = item.color;
        button.appendChild(dot);
      }
      const label = doc.createElement("span");
      label.className = "gt-menu-label";
      label.textContent = item.label;
      button.appendChild(label);
      if (item.meta) {
        const meta = doc.createElement("span");
        meta.className = "gt-menu-meta";
        meta.textContent = item.meta;
        button.appendChild(meta);
      }
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (item.disabled) {
          return;
        }
        this.close();
        item.onSelect(event);
      });
      if (item.onContextMenu) {
        button.addEventListener("contextmenu", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (item.disabled) {
            return;
          }
          this.close();
          item.onContextMenu?.(event);
        });
      }
      menu.appendChild(button);
    }

    this.mount(menu, x, y);
  }

  close(): void {
    for (const fn of this.cleanup.splice(0)) {
      try {
        fn();
      } catch {
        // Ignore.
      }
    }
    if (this.element) {
      try {
        this.element.remove();
      } catch {
        // Ignore.
      }
      this.element = null;
    }
  }

  dispose(): void {
    this.close();
  }

  // ---------------------------------------------------------------- internal

  private createMenu(): HTMLElement {
    const doc = this.deps.doc;
    const menu = doc.createElement("div");
    menu.id = "grouptab-context-menu";
    menu.className = "gt-context-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("data-gt-owner", "grouptab");
    return menu;
  }

  private createSeparator(): HTMLElement {
    const sep = this.deps.doc.createElement("div");
    sep.className = "gt-menu-separator";
    sep.setAttribute("role", "separator");
    return sep;
  }

  private mount(menu: HTMLElement, x: number, y: number): void {
    const doc = this.deps.doc;
    const root = doc.documentElement;
    root.appendChild(menu);
    this.element = menu;

    const rect = menu.getBoundingClientRect();
    const maxX = Math.max(4, (doc.defaultView?.innerWidth ?? 1024) - rect.width - 6);
    const maxY = Math.max(4, (doc.defaultView?.innerHeight ?? 768) - rect.height - 6);
    menu.style.left = `${Math.max(4, Math.min(x, maxX))}px`;
    menu.style.top = `${Math.max(4, Math.min(y, maxY))}px`;

    const onPointerDown = (event: Event) => {
      if (this.element && this.isInsideMenu(event)) {
        return;
      }
      this.close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        this.close();
      }
    };
    const onBlur = () => this.close();
    // Defer registration so the opening click does not immediately close it.
    const timer = setTimeout(() => {
      doc.addEventListener("mousedown", onPointerDown, true);
      doc.addEventListener("keydown", onKeyDown, true);
      doc.defaultView?.addEventListener("blur", onBlur);
    }, 0);
    this.cleanup = [
      () => clearTimeout(timer),
      () => doc.removeEventListener("mousedown", onPointerDown, true),
      () => doc.removeEventListener("keydown", onKeyDown, true),
      () => doc.defaultView?.removeEventListener("blur", onBlur),
    ];
  }

  /**
   * Cross-compartment safe containment check. `event.target` from chrome code
   * is an Xray wrapper, so `target instanceof Object` is not reliable; checking
   * the composed path / `contains` prevents an inside click from being treated
   * as an outside click (which closed the menu before its button could act).
   */
  private isInsideMenu(event: Event): boolean {
    if (!this.element) {
      return false;
    }
    try {
      const path = typeof (event as any).composedPath === "function"
        ? ((event as any).composedPath() as unknown[])
        : [];
      if (path.includes(this.element)) {
        return true;
      }
    } catch {
      // Fall through to contains().
    }
    try {
      return Boolean(event.target && this.element.contains(event.target as Node));
    } catch {
      return false;
    }
  }
}
