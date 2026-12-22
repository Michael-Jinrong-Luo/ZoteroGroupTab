import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  UiContext,
} from "../../kernel/contracts";
import type { TabPort } from "../../core/ports";
import type { ScopedLogger } from "../../kernel/logger";
import type { GroupsService } from "../groups-core/types";

let tabPortRef: TabPort | undefined;
let groupsRef: GroupsService | undefined;
let uiRef: UiContext | undefined;
let logRef: ScopedLogger | undefined;
let enabledRef = true;
let paletteEnabledRef = true;

interface AttachedWindow {
  win: Window;
  handler: (event: KeyboardEvent) => void;
}

const attached = new Map<string, AttachedWindow>();

function isEditableTarget(target: EventTarget | null): boolean {
  try {
    const element = target as HTMLElement | null;
    if (!element || !element.tagName) {
      return false;
    }
    const tag = element.tagName.toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      return true;
    }
    return Boolean((element as HTMLElement).isContentEditable);
  } catch {
    return false;
  }
}

function handleKeyDown(event: KeyboardEvent, windowId: string): void {
  if (event.defaultPrevented || isEditableTarget(event.target)) {
    return;
  }
  const ui = uiRef;
  const groups = groupsRef;
  const logger = logRef;
  if (!ui || !groups) {
    return;
  }

  // Ctrl/Cmd+K: command palette.
  if (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    (event.code === "KeyK" || event.key.toLowerCase() === "k")
  ) {
    if (!paletteEnabledRef) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    logger?.info("hotkeys.palette", "Palette shortcut pressed", { windowId });
    void ui.execute("palette.open", { windowId });
    return;
  }

  // Alt+1..9: jump to the Nth group (by order).
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    if (!enabledRef) {
      return;
    }
    const match = /^Digit([1-9])$/.exec(event.code) ?? /^([1-9])$/.exec(event.key);
    const digit = match ? Number(match[1]) : NaN;
    if (!Number.isFinite(digit)) {
      return;
    }
    const snapshot = groups.getWindowSnapshot(windowId);
    const view = snapshot.groups[digit - 1];
    if (!view) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    logger?.info("hotkeys.group_jump", "Jumped to group by number", {
      windowId,
      index: digit,
      groupId: view.group.id,
    });
    void ui.execute("group.focus", { windowId, groupId: view.group.id });
    return;
  }

  // Ctrl+Shift+ArrowLeft/ArrowRight: cycle through groups that have members.
  if (
    event.ctrlKey &&
    event.shiftKey &&
    !event.altKey &&
    !event.metaKey &&
    (event.key === "ArrowLeft" || event.key === "ArrowRight")
  ) {
    if (!enabledRef) {
      return;
    }
    const snapshot = groups.getWindowSnapshot(windowId);
    const views = snapshot.groups.filter((view) => view.members.length > 0);
    if (!views.length) {
      return;
    }
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const currentBinding = snapshot.selectedTabId
      ? snapshot.bindings.find((binding) => binding.tabId === snapshot.selectedTabId && !binding.orphaned)
      : undefined;
    const currentIndex = currentBinding
      ? views.findIndex((view) => view.group.id === currentBinding.groupId)
      : -1;
    const nextIndex =
      currentIndex === -1
        ? direction > 0
          ? 0
          : views.length - 1
        : (currentIndex + direction + views.length) % views.length;
    const target = views[nextIndex];
    if (!target) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    logger?.info("hotkeys.group_cycle", "Cycled to group", {
      windowId,
      groupId: target.group.id,
      direction: direction > 0 ? "next" : "previous",
    });
    void ui.execute("group.focus", { windowId, groupId: target.group.id });
  }
}

function attachWindow(windowId: string): void {
  if (attached.has(windowId)) {
    return;
  }
  const win = tabPortRef?.getWindow(windowId);
  const doc = win?.document;
  if (!win || !doc) {
    return;
  }
  const handler = (event: KeyboardEvent): void => {
    handleKeyDown(event, windowId);
  };
  doc.addEventListener("keydown", handler, true);
  attached.set(windowId, { win, handler });
}

function detachWindow(windowId: string): void {
  const entry = attached.get(windowId);
  if (!entry) {
    return;
  }
  try {
    entry.win.document.removeEventListener("keydown", entry.handler, true);
  } catch {
    // Window may be gone.
  }
  attached.delete(windowId);
}

function detachAll(): void {
  for (const windowId of [...attached.keys()]) {
    detachWindow(windowId);
  }
}

function setSetting(ctx: { services: { tryGet<T>(id: string): T | undefined } }, key: string, value: boolean): void {
  const manager = ctx.services.tryGet<{ getContext?: (id: string) => any }>("features");
  manager?.getContext?.("group-hotkeys")?.settings?.set(key, value);
}

const commands: CommandContribution[] = [
  {
    id: "hotkeys.setEnabled",
    title: "grouptab-hotkeys-enabled",
    async run(args, ctx) {
      const enabled = Boolean(args?.enabled);
      enabledRef = enabled;
      setSetting(ctx, "enabled", enabled);
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return enabled;
    },
  },
  {
    id: "hotkeys.setPaletteEnabled",
    title: "grouptab-hotkeys-palette-enabled",
    async run(args, ctx) {
      const enabled = Boolean(args?.enabled);
      paletteEnabledRef = enabled;
      setSetting(ctx, "paletteEnabled", enabled);
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return enabled;
    },
  },
];


/**
 * Global keyboard shortcuts: Alt+1..9 jumps to a group, Ctrl+Shift+←/→ cycles
 * groups, Ctrl/Cmd+K opens the command palette. Each shortcut group can be
 * disabled in settings; listeners are attached per main window and removed on
 * window unload / feature teardown.
 */
export const groupHotkeysFeature: FeatureModule = {
  id: "group-hotkeys",
  name: "Group Hotkeys",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  settings: [
    {
      key: "enabled",
      type: "boolean",
      default: true,
      label: "grouptab-hotkeys-enabled",
    },
    {
      key: "paletteEnabled",
      type: "boolean",
      default: true,
      label: "grouptab-hotkeys-palette-enabled",
    },
  ],
  commands,
  events: [
    {
      event: "window:loaded",
      type: "on",
      handler: (payload: any) => {
        if (payload?.windowId) {
          attachWindow(payload.windowId);
        }
      },
    },
    {
      event: "window:unloaded",
      type: "on",
      handler: (payload: any) => {
        if (payload?.windowId) {
          detachWindow(payload.windowId);
        }
      },
    },
  ],
  setup(ctx: FeatureContext) {
    const tabPort = ctx.services.get<TabPort>("tabPort");
    const groups = ctx.services.get<GroupsService>("groups");
    tabPortRef = tabPort;
    groupsRef = groups;
    uiRef = ctx.services.tryGet<UiContext>("ui") ?? ctx.ui;
    logRef = ctx.logger;
    enabledRef = ctx.settings.get("enabled") !== false;
    paletteEnabledRef = ctx.settings.get("paletteEnabled") !== false;
    ctx.disposables.add(
      ctx.settings.subscribe("enabled", (value) => {
        enabledRef = value !== false;
      }),
    );
    ctx.disposables.add(
      ctx.settings.subscribe("paletteEnabled", (value) => {
        paletteEnabledRef = value !== false;
      }),
    );
    for (const ref of tabPort.listWindows()) {
      attachWindow(ref.windowId);
    }
    ctx.disposables.addFn(() => {
      detachAll();
      if (tabPortRef === tabPort) {
        tabPortRef = undefined;
      }
    });
    ctx.logger.info("feature.setup", "group-hotkeys ready", {
      enabled: enabledRef,
      paletteEnabled: paletteEnabledRef,
      windows: attached.size,
    });
  },
};
