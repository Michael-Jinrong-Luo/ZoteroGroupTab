import type { Disposable } from "../../kernel/contracts";

export interface NativeMenuContext {
  tabID?: string;
  tabType?: string;
  tabSubType?: string;
  items?: unknown[];
  menuElem?: any;
  setVisible?: (visible: boolean) => void;
  setEnabled?: (enabled: boolean) => void;
  setL10nArgs?: (args: string) => void;
  [key: string]: any;
}

export type NativeMenuItemFactory = (ctx: NativeMenuContext) => NativeMenuItemSpec[];

/**
 * Portable description of a native menu item. Features describe items with
 * this shape; the adapter translates them to Zotero.MenuManager MenuData.
 */
export interface NativeMenuItemSpec {
  type: "menuitem" | "separator" | "submenu";
  /** Fluent message id from the plugin FTL. */
  l10nId?: string;
  /** Fluent variables as a JSON string, e.g. '{"name":"Reading"}'. */
  l10nArgs?: string;
  /**
   * Pre-translated fallback label. Applied synchronously in the showing hook so
   * items never render blank while Fluent's async DOM localization catches up
   * (which can be throttled in background windows).
   */
  label?: string;
  /** Static children, or a factory evaluated each time the parent popup opens. */
  children?: NativeMenuItemSpec[] | NativeMenuItemFactory;
  /** Initial disabled state (applied through the showing hook). */
  disabled?: boolean;
  /** Stable key suffix for dynamically generated children (unique per popup). */
  key?: string;
  onShowing?: (event: unknown, ctx: NativeMenuContext) => void;
  onCommand?: (event: unknown, ctx: NativeMenuContext) => void;
}

export interface NativeMenuRegistration {
  /** Menu id unique within the plugin (MenuManager namespaces it with pluginId). */
  menuId: string;
  pluginId: string;
  /** MenuManager target, e.g. "main/tab". */
  target: string;
  items: NativeMenuItemSpec[];
}

export interface NativeMenuAdapter {
  available(): boolean;
  register(registration: NativeMenuRegistration): Disposable;
}

type RawMenuData = Record<string, any>;

interface PendingSubmenu {
  spec: NativeMenuItemSpec;
  factory: NativeMenuItemFactory;
  children: RawMenuData[];
}

function sanitizeKey(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "_") || "item";
}

/**
 * Thin adapter over `Zotero.MenuManager` (Zotero 9 / 10). Keeps MenuManager
 * quirks in one place:
 * - validation shallow-copies menu data and replaces entries in the caller's
 *   `menus` array; validated submenu objects share the same child array, so a
 *   dynamic submenu can be refreshed in place when the popup opens;
 * - dynamically created children bypass validation and therefore need `_key`
 *   and `_mainKey` tokens supplied by us;
 * - top-level `onShowing` runs on the popup's `popupshowing` event; child
 *   `onShowing` runs right after the child is inserted;
 * - Firefox/XUL will not open a `<menupopup>` that has no DOM children at the
 *   moment the parent popup is shown, so MenuManager-created submenus appear
 *   dead. After every `updateMenuPopup` call we seed an empty submenu with a
 *   disposable placeholder; when the submenu opens, MenuManager replaces it
 *   with the real (dynamic) items.
 */
export class ZoteroNativeMenuAdapter implements NativeMenuAdapter {
  private readonly handles = new Set<() => void>();
  private readonly menuClasses = new Set<string>();
  private readonly registrations: Array<{
    pluginId: string;
    menuId: string;
    items: NativeMenuItemSpec[];
  }> = [];
  private originalUpdateMenuPopup: ((...args: any[]) => any) | null = null;
  private hookedManager: any;

  available(): boolean {
    return (
      typeof Zotero !== "undefined" && Boolean((Zotero as any)?.MenuManager?.registerMenu)
    );
  }

  register(registration: NativeMenuRegistration): Disposable {
    const manager = typeof Zotero !== "undefined" ? (Zotero as any)?.MenuManager : undefined;
    if (!manager?.registerMenu) {
      throw new Error("Zotero.MenuManager is unavailable");
    }
    const mainKeyToken = sanitizeKey(registration.menuId);
    const pending: PendingSubmenu[] = [];
    let dynamicCounter = 0;

    const build = (spec: NativeMenuItemSpec, dynamic: boolean): RawMenuData => {
      const menuType =
        spec.type === "separator" ? "separator" : spec.type === "submenu" ? "submenu" : "menuitem";
      const data: RawMenuData = { menuType };
      if (menuType !== "separator") {
        if (spec.l10nId) {
          data.l10nID = spec.l10nId;
        }
        if (spec.l10nArgs) {
          data.l10nArgs = spec.l10nArgs;
        }
      }
      if (dynamic) {
        dynamicCounter += 1;
        const suffix = sanitizeKey(spec.key ?? `item-${dynamicCounter}`);
        data._key = `zotero-custom-menu-${suffix}`;
        data._mainKey = mainKeyToken;
      }
      const factory = typeof spec.children === "function" ? spec.children : undefined;
      if (menuType === "submenu") {
        if (factory) {
          const children: RawMenuData[] = [];
          data.menus = children;
          pending.push({ spec, factory, children });
        } else {
          const staticChildren = Array.isArray(spec.children) ? spec.children : [];
          data.menus = staticChildren.map((child) => build(child, dynamic));
        }
      }
      if (factory || spec.onShowing || spec.disabled !== undefined || spec.label) {
        data.onShowing = (event: unknown, ctx: NativeMenuContext) => {
          if (spec.label && ctx.menuElem?.setAttribute) {
            ctx.menuElem.setAttribute("label", spec.label);
          }
          if (factory) {
            const entry = pending.find((item) => item.spec === spec);
            if (entry) {
              const built = entry.factory(ctx).map((child) => build(child, true));
              entry.children.length = 0;
              entry.children.push(...built);
            }
          }
          if (spec.disabled !== undefined) {
            ctx.setEnabled?.(!spec.disabled);
          }
          spec.onShowing?.(event, ctx);
        };
      }
      if (spec.onCommand) {
        data.onCommand = (event: unknown, ctx: NativeMenuContext) => {
          spec.onCommand?.(event, ctx);
        };
      }
      return data;
    };

    const menus = registration.items.map((spec) => build(spec, false));
    const key = manager.registerMenu({
      menuID: registration.menuId,
      pluginID: registration.pluginId,
      target: registration.target,
      menus,
    });
    if (!key || typeof key !== "string") {
      throw new Error(`Zotero.MenuManager rejected menu '${registration.menuId}'`);
    }

    this.menuClasses.add(`${registration.pluginId}-${registration.menuId}`);
    this.registrations.push({
      pluginId: registration.pluginId,
      menuId: registration.menuId,
      items: registration.items,
    });
    this.hookManager(manager);

    let disposed = false;
    const dispose = (): void => {
      if (disposed) {
        return;
      }
      disposed = true;
      this.handles.delete(dispose);
      this.menuClasses.delete(`${registration.pluginId}-${registration.menuId}`);
      const index = this.registrations.findIndex(
        (item) => item.pluginId === registration.pluginId && item.menuId === registration.menuId,
      );
      if (index >= 0) {
        this.registrations.splice(index, 1);
      }
      try {
        manager.unregisterMenu(key);
      } catch {
        // Unregister is best-effort during teardown.
      }
      this.unhookIfIdle();
    };
    this.handles.add(dispose);
    return { dispose };
  }

  /** Unregisters every menu still registered through this adapter. */
  destroy(): void {
    for (const dispose of [...this.handles]) {
      dispose();
    }
    this.unhookIfIdle();
  }

  // ---------------------------------------------------------------- internal

  private hookManager(manager: any): void {
    if (this.originalUpdateMenuPopup || typeof manager.updateMenuPopup !== "function") {
      return;
    }
    const original = manager.updateMenuPopup.bind(manager);
    this.originalUpdateMenuPopup = original;
    this.hookedManager = manager;
    manager.updateMenuPopup = (...args: any[]) => {
      const result = original(...args);
      try {
        this.prefillSubmenus(args[0], args[3]);
      } catch {
        // Prefill is best-effort; MenuManager's own submenu hook still works.
      }
      return result;
    };
  }

  private unhookIfIdle(): void {
    if (this.handles.size || !this.originalUpdateMenuPopup || !this.hookedManager) {
      return;
    }
    try {
      this.hookedManager.updateMenuPopup = this.originalUpdateMenuPopup;
    } catch {
      // Ignore.
    }
    this.originalUpdateMenuPopup = null;
    this.hookedManager = undefined;
  }

  private prefillSubmenus(popupElem: any, args: any): void {
    if (!popupElem?.querySelectorAll) {
      return;
    }
    for (const menu of Array.from(popupElem.querySelectorAll("menu")) as any[]) {
      const tokens = Array.from(menu.classList ?? []).map((token) =>
        String(token).replace(/\\/g, ""),
      );
      const registration = this.registrations.find((item) =>
        tokens.includes(`${item.pluginId}-${item.menuId}`),
      );
      if (!registration) {
        continue;
      }
      const subPopup = menu.querySelector(":scope > menupopup") ?? menu.querySelector("menupopup");
      if (!subPopup) {
        continue;
      }
      const l10nId = menu.getAttribute("data-l10n-id");
      const spec = this.findSubmenuSpec(registration.items, l10nId);
      if (!spec) {
        continue;
      }
      // Fluent DOM localization on a dynamically created <menu> breaks XUL
      // submenu opening (the popup never shows). Keep a plain marker attribute
      // and the pre-translated label instead of data-l10n-id.
      if (l10nId) {
        menu.setAttribute("data-gt-menu-id", l10nId);
      }
      if (spec.label) {
        menu.setAttribute("label", spec.label);
      }
      menu.removeAttribute("data-l10n-id");
      menu.removeAttribute("data-l10n-args");
      const baseCtx =
        typeof args?.getContext === "function" ? args.getContext() ?? {} : {};
      const ctx: NativeMenuContext = {
        ...baseCtx,
        menuElem: menu,
        setVisible: () => undefined,
        setEnabled: () => undefined,
        setL10nArgs: () => undefined,
      };
      const children =
        typeof spec.children === "function"
          ? spec.children(ctx)
          : Array.isArray(spec.children)
            ? spec.children
            : [];
      this.fillSubmenu(subPopup, children, ctx);
    }
  }

  private findSubmenuSpec(
    items: NativeMenuItemSpec[],
    l10nId: string | null,
  ): NativeMenuItemSpec | undefined {
    for (const item of items) {
      if (item.type === "submenu" && l10nId && item.l10nId === l10nId) {
        return item;
      }
      if (item.type === "submenu" && Array.isArray(item.children)) {
        const nested = this.findSubmenuSpec(item.children, l10nId);
        if (nested) {
          return nested;
        }
      }
    }
    return undefined;
  }

  private fillSubmenu(
    subPopup: any,
    specs: NativeMenuItemSpec[],
    ctx: NativeMenuContext,
  ): void {
    while (subPopup.firstChild) {
      subPopup.removeChild(subPopup.firstChild);
    }
    const doc = subPopup.ownerDocument;
    if (!doc?.createXULElement) {
      return;
    }
    for (const child of specs) {
      if (child.type === "separator") {
        const sep = doc.createXULElement("menuseparator");
        sep.className = "zotero-custom-menu-item zotero-custom-menu-prefilled";
        subPopup.appendChild(sep);
        continue;
      }
      if (child.type === "submenu") {
        const menu = doc.createXULElement("menu");
        menu.className = "zotero-custom-menu-item zotero-custom-menu-prefilled";
        if (child.label) {
          menu.setAttribute("label", child.label);
        }
        const popup = doc.createXULElement("menupopup");
        menu.appendChild(popup);
        const nested =
          typeof child.children === "function"
            ? child.children(ctx)
            : Array.isArray(child.children)
              ? child.children
              : [];
        this.fillSubmenu(popup, nested, ctx);
        subPopup.appendChild(menu);
        continue;
      }
      const item = doc.createXULElement("menuitem");
      item.className = "zotero-custom-menu-item zotero-custom-menu-prefilled";
      item.setAttribute("label", child.label ?? "");
      if (child.disabled) {
        item.setAttribute("disabled", "true");
      }
      item.addEventListener("command", (event: Event) => {
        if (event.target !== event.currentTarget) {
          return;
        }
        child.onCommand?.(event, ctx);
      });
      subPopup.appendChild(item);
    }
  }
}
