import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  UiContext,
} from "../../kernel/contracts";
import {
  matchesPaletteQuery,
  type PaletteItem,
  type PaletteService,
} from "../../core/palette";
import type { TabPort } from "../../core/ports";
import type { Registry } from "../../kernel/registry";
import type { GroupsService } from "../groups-core/types";
import { PaletteController } from "./palette";

let service: PaletteService | undefined;
const controllers = new Map<string, PaletteController>();
let tabPortRef: TabPort | undefined;
let l10nRef: FeatureContext["l10n"] | undefined;
let loggerRef: FeatureContext["logger"] | undefined;
let uiRef: UiContext | undefined;

const commands: CommandContribution[] = [
  {
    id: "palette.open",
    title: "grouptab-palette-placeholder",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const win = tabPortRef?.getWindow(windowId);
      if (!win || !(win as any).document || !l10nRef || !service || !loggerRef) {
        ctx.services
          .tryGet<UiContext>("ui")
          ?.toast(ctx.l10n.t("grouptab-palette-no-window"), "warn");
        return false;
      }
      let controller = controllers.get(windowId);
      if (!controller) {
        controller = new PaletteController({
          win,
          windowId,
          l10n: l10nRef,
          service,
          logger: loggerRef,
        });
        controllers.set(windowId, controller);
      }
      controller.open();
      return true;
    },
  },
  {
    id: "palette.close",
    title: "grouptab-palette-placeholder",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        return false;
      }
      const controller = controllers.get(windowId);
      if (!controller) {
        return false;
      }
      controller.close();
      return true;
    },
  },
];

function registerBuiltinProviders(
  palette: PaletteService,
  deps: {
    registry: Registry;
    groups: GroupsService;
    tabPort: TabPort;
    l10n: FeatureContext["l10n"];
    ui: UiContext;
    disposables: FeatureContext["disposables"];
  },
): void {
  const { registry, groups, tabPort, l10n, ui, disposables } = deps;

  disposables.add(palette.registerProvider({
    id: "commands",
    search(query, context) {
      const items: PaletteItem[] = [];
      for (const command of registry.commands()) {
        if (!command.palette) {
          continue;
        }
        const title = l10n.t(command.title);
        const haystack = `${title} ${command.id} ${command.description ?? ""}`;
        if (!matchesPaletteQuery(haystack, query)) {
          continue;
        }
        const commandId = command.id;
        items.push({
          id: `command:${commandId}`,
          kind: "command",
          title,
          subtitle: commandId,
          keywords: commandId,
          run: () => {
            void ui.execute(commandId, { windowId: context.windowId });
          },
        });
      }
      return items;
    },
  }));

  disposables.add(palette.registerProvider({
    id: "tabs",
    search(query, context) {
      const items: PaletteItem[] = [];
      for (const tab of tabPort.listTabs(context.windowId)) {
        if (tab.pinned) {
          continue;
        }
        const kindLabel = l10n.t(`grouptab-tab-type-${tab.kind}`);
        const title = tab.title || l10n.t("grouptab-tab-untitled");
        if (!matchesPaletteQuery(`${title} ${kindLabel}`, query)) {
          continue;
        }
        const tabId = tab.tabId;
        items.push({
          id: `tab:${tabId}`,
          kind: "tab",
          title,
          subtitle: kindLabel,
          keywords: title,
          run: () => {
            void ui.execute("tab.select", { windowId: context.windowId, tabId });
          },
        });
      }
      return items;
    },
  }));

  disposables.add(palette.registerProvider({
    id: "groups",
    search(query, context) {
      const items: PaletteItem[] = [];
      for (const view of groups.getWindowSnapshot(context.windowId).groups) {
        if (!matchesPaletteQuery(view.group.name, query)) {
          continue;
        }
        const groupId = view.group.id;
        items.push({
          id: `group:${groupId}`,
          kind: "group",
          title: view.group.name,
          subtitle: l10n.t("grouptab-group-tab-count", { count: view.memberCount }),
          keywords: view.group.name,
          run: () => {
            void ui.execute("group.focus", { windowId: context.windowId, groupId });
          },
        });
      }
      return items;
    },
  }));
}

/**
 * Quick switcher / command palette (Ctrl/Cmd+K): searches tabs, groups,
 * commands and any provider registered through the `palette` service
 * (e.g. workspaces). Providers are isolated: a failing provider never breaks
 * the palette.
 */
export const quickSwitcherFeature: FeatureModule = {
  id: "quick-switcher",
  name: "Quick Switcher",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  commands,
  events: [
    {
      event: "window:unloaded",
      type: "on",
      handler: (payload: any) => {
        const windowId = payload?.windowId;
        if (!windowId) {
          return;
        }
        const controller = controllers.get(windowId);
        if (controller) {
          controller.dispose();
          controllers.delete(windowId);
        }
      },
    },
  ],
  setup(ctx: FeatureContext) {
    const registry = ctx.services.get<Registry>("registry");
    const groups = ctx.services.get<GroupsService>("groups");
    const tabPort = ctx.services.get<TabPort>("tabPort");
    tabPortRef = tabPort;
    l10nRef = ctx.l10n;
    loggerRef = ctx.logger;
    uiRef = ctx.services.tryGet<UiContext>("ui") ?? ctx.ui;
    void uiRef;
    const palette = ctx.services.tryGet<PaletteService>("palette");
    if (!palette) {
      ctx.logger.warn("quick-switcher.no_registry", "Palette registry is unavailable");
      return;
    }
    service = palette;
    registerBuiltinProviders(palette, {
      registry,
      groups,
      tabPort,
      l10n: ctx.l10n,
      ui: ctx.services.tryGet<UiContext>("ui") ?? ctx.ui,
      disposables: ctx.disposables,
    });
    ctx.disposables.addFn(() => {
      for (const controller of controllers.values()) {
        controller.dispose();
      }
      controllers.clear();
      if (service === palette) {
        service = undefined;
      }
    });
    ctx.logger.info("feature.setup", "quick-switcher ready", {
      providers: palette.providers().map((provider) => provider.id),
    });
  },
};
