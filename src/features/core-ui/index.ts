import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  MenuContribution,
  UiContext,
} from "../../kernel/contracts";
import type { TabPort } from "../../core/ports";
import type { FeatureManager } from "../../kernel/feature-manager";
import type { StateStore } from "../../kernel/state-store";
import { normalizePreviewShortcut } from "../../core/preview-shortcut";

const MIN_PANEL_WIDTH = 220;
const MAX_PANEL_WIDTH = 640;
const MIN_PANEL_HEIGHT = 140;
const MAX_PANEL_HEIGHT = 640;

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.round(value)));
}

const commands: CommandContribution[] = [
  {
    id: "tab.select",
    title: "grouptab-tab-select",
    async run(args, ctx) {
      const tabPort = ctx.services.get<TabPort>("tabPort");
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId || !args?.tabId) {
        throw new Error("windowId and tabId are required");
      }
      await tabPort.select(windowId, String(args.tabId));
      return true;
    },
  },
  {
    id: "tab.close",
    title: "grouptab-tab-close",
    async run(args, ctx) {
      const tabPort = ctx.services.get<TabPort>("tabPort");
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId || !args?.tabId) {
        throw new Error("windowId and tabId are required");
      }
      await tabPort.close(windowId, [String(args.tabId)]);
      return true;
    },
  },
  {
    id: "tab.closeMany",
    title: "grouptab-tab-close-many",
    async run(args, ctx) {
      const tabPort = ctx.services.get<TabPort>("tabPort");
      const windowId = args?.windowId ?? ctx.windowId;
      const tabIds = Array.isArray(args?.tabIds) ? args.tabIds.map(String) : [];
      if (!windowId || !tabIds.length) {
        return 0;
      }
      await tabPort.close(windowId, tabIds);
      return tabIds.length;
    },
  },
  {
    id: "ui.setPreviewEnabled",
    title: "grouptab-settings-preview",
    async run(args, ctx) {
      const store = ctx.services.get<StateStore>("stateStore");
      const enabled = Boolean(args?.enabled);
      store.mutate((draft) => {
        draft.core.ui.previewEnabled = enabled;
      });
      return enabled;
    },
  },
  {
    id: "ui.setPreviewLargeKey",
    title: "grouptab-settings-preview-large-key",
    async run(args, ctx) {
      const store = ctx.services.get<StateStore>("stateStore");
      const key = String(args?.key ?? "").trim();
      if (!key) {
        return false;
      }
      const normalized = normalizePreviewShortcut(key);
      store.mutate((draft) => {
        draft.core.ui.previewLargeKey = normalized;
      });
      return normalized;
    },
  },
  {
    id: "ui.openHub",
    title: "grouptab-hub-title",
    async run(args, ctx) {
      ctx.services.tryGet<UiContext>("ui")?.openHub?.(args?.tabId ? String(args.tabId) : undefined);
      return true;
    },
  },
  {
    id: "ui.openSettings",
    title: "grouptab-settings-pane-title",
    async run(_args, ctx) {
      const ui = ctx.services.tryGet<UiContext>("ui");
      if (ui?.openSettings) {
        ui.openSettings();
        return true;
      }
      try {
        (Zotero as any).Utilities?.Internal?.openPreferences?.("group-tab-prefs");
      } catch {
        // Ignore.
      }
      return true;
    },
  },
  {
    id: "ui.setPanelSize",
    title: "grouptab-panel-dock",
    async run(args, ctx) {
      const store = ctx.services.get<StateStore>("stateStore");
      store.mutate((draft) => {
        draft.core.ui.panelWidth = clamp(
          Number(args?.width),
          MIN_PANEL_WIDTH,
          MAX_PANEL_WIDTH,
          draft.core.ui.panelWidth,
        );
        draft.core.ui.panelHeight = clamp(
          Number(args?.height),
          MIN_PANEL_HEIGHT,
          MAX_PANEL_HEIGHT,
          draft.core.ui.panelHeight,
        );
      });
      const ui = store.peek().core.ui;
      return { width: ui.panelWidth, height: ui.panelHeight };
    },
  },
  {
    id: "ui.setLauncherPosition",
    title: "grouptab-panel-show",
    async run(args, ctx) {
      const store = ctx.services.get<StateStore>("stateStore");
      const left = Number(args?.left);
      const top = Number(args?.top);
      if (!Number.isFinite(left) || !Number.isFinite(top)) {
        return null;
      }
      const position = { left: Math.round(left), top: Math.round(top) };
      store.mutate((draft) => {
        draft.core.ui.launcherPosition = position;
      });
      return position;
    },
  },
  {
    id: "feature.setEnabled",
    title: "grouptab-features-title",
    async run(args, ctx) {
      const id = String(args?.id ?? "");
      const enabled = Boolean(args?.enabled);
      const manager = ctx.services.get<FeatureManager>("features");
      const ok = await manager.setEnabled(id, enabled);
      if (!ok && !enabled) {
        const ui = ctx.services.tryGet<UiContext>("ui");
        const state = manager.states().find((item) => item.id === id);
        if (state?.protected) {
          ui?.toast(ctx.l10n.t("grouptab-feature-core"), "warn");
        }
      }
      return { id, enabled, ok };
    },
  },
  {
    id: "ui.refresh",
    title: "grouptab-action-refresh",
    palette: true,
    async run(_args, ctx) {
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return true;
    },
  },
];

const menus: MenuContribution[] = [
  {
    id: "core-ui.menu.closeTab",
    surface: "tab",
    label: "grouptab-tab-close",
    commandId: "tab.close",
    separatorBefore: true,
    danger: true,
    priority: 40,
    when: (context) => Boolean(context.tabId) && !context.tab?.pinned,
  },
];

/**
 * Application-level UI/workspace commands shared by all features (tab select /
 * close, panel sizing, feature toggles, refresh). Kept as a protected core
 * feature so features never need to call each other's commands directly.
 */
export const coreUiFeature: FeatureModule = {
  id: "core-ui",
  name: "Workspace UI",
  version: "0.1.0",
  protected: true,
  enabledByDefault: true,
  commands,
  menus,
  setup(ctx: FeatureContext) {
    ctx.logger.info("feature.setup", "core-ui ready");
  },
};
