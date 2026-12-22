import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  MenuContribution,
  UiContext,
} from "../../kernel/contracts";
import type { ItemPort } from "../../core/ports";
import type { GroupsService } from "../groups-core/types";
import type { ReadingQueueService } from "../reading-queue/service";
import {
  GroupSortService,
  SORT_KEYS,
  isSortDirection,
  isSortKey,
  type SortDirection,
  type SortKey,
} from "./service";

let service: GroupSortService | undefined;
let lastDirection: SortDirection = "asc";

function requireService(): GroupSortService {
  if (!service) {
    throw new Error("group-sort service is not ready");
  }
  return service;
}

const commands: CommandContribution[] = [
  {
    id: "group.sort",
    title: "grouptab-sort-menu",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const groupId = String(args?.groupId ?? "");
      const by = args?.by;
      if (!isSortKey(by)) {
        throw new Error(`Invalid sort key: ${String(by)}`);
      }
      const direction: SortDirection = isSortDirection(args?.direction)
        ? args.direction
        : lastDirection;
      lastDirection = direction;
      const result = await requireService().sortGroup(windowId, groupId, by, direction);
      const ui = ctx.services.tryGet<UiContext>("ui");
      ui?.toast(
        ctx.l10n.t(result.sorted >= 2 ? "grouptab-sort-done" : "grouptab-sort-empty"),
        "info",
      );
      ui?.refresh();
      return result;
    },
  },
];

const menus: MenuContribution[] = SORT_KEYS.map((key, index) => ({
  id: `group-sort.menu.${key}`,
  surface: "group" as const,
  label: `grouptab-sort-${key}`,
  commandId: "group.sort",
  args: (context: any) => ({ groupId: context.groupId, by: key }),
  priority: 68 - index,
}));


/**
 * Group sort: one-shot sorting of a group's tabs from the group panel, the
 * group context menu or the `group.sort` command. Exposes the `groupSort`
 * service so future features (organize wizard) can reuse the sorting logic.
 */
export const groupSortFeature: FeatureModule = {
  id: "group-sort",
  name: "Group Sort",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  commands,
  menus,
  setup(ctx: FeatureContext) {
    const groups = ctx.services.get<GroupsService>("groups");
    const itemPort = ctx.services.get<ItemPort>("itemPort");
    service = new GroupSortService({
      groups,
      itemPort,
      reading: () => ctx.services.tryGet<ReadingQueueService>("readingQueue"),
      logger: ctx.logger,
    });
    const svc = service;
    ctx.services.provide("groupSort", svc);
    ctx.disposables.addFn(() => {
      if (service === svc) {
        service = undefined;
      }
    });
    ctx.logger.info("feature.setup", "group-sort ready", { keys: SORT_KEYS.length });
  },
};
