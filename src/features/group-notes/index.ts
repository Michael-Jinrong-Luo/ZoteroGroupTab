import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  MenuContribution,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import { createIcon } from "../../ui/icons";
import type { ItemPort, LibraryPort, TabPort } from "../../core/ports";
import type { GroupsService } from "../groups-core/types";
import {
  DEFAULT_GROUP_NOTES_DATA,
  GroupNotesService,
  type GroupNotesData,
} from "./service";

let service: GroupNotesService | undefined;
let itemPortRef: ItemPort | undefined;

function requireService(): GroupNotesService {
  if (!service) {
    throw new Error("group-notes service is not ready");
  }
  return service;
}

function el(doc: Document, tag: string, className: string, text?: string): HTMLElement {
  const node = doc.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function button(doc: Document, className: string, label: string, onClick: () => void): HTMLButtonElement {
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.textContent = label;
  btn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  return btn;
}

async function withToast<T>(
  ctx: { services: { tryGet<R>(id: string): R | undefined } },
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.services.tryGet<UiContext>("ui")?.toast(message, "warn");
    throw error;
  }
}

const commands: CommandContribution[] = [
  {
    id: "groupNotes.bind",
    title: "grouptab-group-notes-bind",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      const groupId = String(args?.groupId ?? "");
      if (!groupId) {
        throw new Error("groupId is required");
      }
      const binding = await withToast(ctx, async () => {
        const explicit = Number(args?.noteItemID);
        if (args?.noteItemID !== undefined && Number.isFinite(explicit)) {
          return requireService().bind(groupId, explicit);
        }
        if (!windowId) {
          throw new Error("windowId is required");
        }
        return requireService().bindCurrent(windowId, groupId);
      });
      const ui = ctx.services.tryGet<UiContext>("ui");
      ui?.toast(ctx.l10n.t("grouptab-group-notes-bound"), "info");
      ui?.refresh();
      return binding;
    },
  },
  {
    id: "groupNotes.create",
    title: "grouptab-group-notes-create",
    async run(args, ctx) {
      const groupId = String(args?.groupId ?? "");
      if (!groupId) {
        throw new Error("groupId is required");
      }
      const binding = await withToast(ctx, () => requireService().createForGroup(groupId));
      const ui = ctx.services.tryGet<UiContext>("ui");
      ui?.toast(ctx.l10n.t("grouptab-group-notes-created"), "info");
      ui?.refresh();
      return binding;
    },
  },
  {
    id: "groupNotes.unbind",
    title: "grouptab-group-notes-unbind",
    async run(args, ctx) {
      const groupId = String(args?.groupId ?? "");
      const ok = await requireService().unbind(groupId);
      const ui = ctx.services.tryGet<UiContext>("ui");
      if (ok) {
        ui?.toast(ctx.l10n.t("grouptab-group-notes-unbound"), "info");
      }
      ui?.refresh();
      return ok;
    },
  },
  {
    id: "groupNotes.open",
    title: "grouptab-group-notes-open",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      const groupId = String(args?.groupId ?? "");
      if (!windowId || !groupId) {
        throw new Error("windowId and groupId are required");
      }
      const result = await withToast(ctx, () => requireService().open(groupId, windowId));
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return result;
    },
  },
];

const menus: MenuContribution[] = [
  {
    id: "group-notes.menu.bind",
    surface: "group",
    label: "grouptab-group-notes-bind",
    commandId: "groupNotes.bind",
    args: (context) => ({ groupId: context.groupId }),
    when: (context) => Boolean(context.groupId) && !service?.get(context.groupId),
    priority: 67,
  },
  {
    id: "group-notes.menu.create",
    surface: "group",
    label: "grouptab-group-notes-create",
    commandId: "groupNotes.create",
    args: (context) => ({ groupId: context.groupId }),
    when: (context) => Boolean(context.groupId) && !service?.get(context.groupId),
    priority: 66,
  },
  {
    id: "group-notes.menu.open",
    surface: "group",
    label: "grouptab-group-notes-open",
    commandId: "groupNotes.open",
    args: (context) => ({ groupId: context.groupId }),
    when: (context) => Boolean(context.groupId) && Boolean(service?.get(context.groupId)),
    priority: 67,
  },
  {
    id: "group-notes.menu.unbind",
    surface: "group",
    label: "grouptab-group-notes-unbind",
    commandId: "groupNotes.unbind",
    args: (context) => ({ groupId: context.groupId }),
    when: (context) => Boolean(context.groupId) && Boolean(service?.get(context.groupId)),
    priority: 66,
  },
];

const slots: SlotContribution[] = [
  {
    id: "group-notes.slot.group",
    slot: "panel.group.sections",
    priority: 70,
    render(ctx) {
      const svc = requireService();
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const groupId = ctx.group.id as string;
      const binding = svc.get(groupId);
      // Unbound groups stay clean: actions live in the group context menu.
      if (!binding) {
        return null;
      }
      const row = el(doc, "div", "gt-group-notes");
      row.setAttribute("data-group-note", String(binding.noteItemID));
      const missing = itemPortRef ? !itemPortRef.exists(binding.noteItemID) : false;
      const title = missing
        ? l10n.t("grouptab-group-notes-missing")
        : (itemPortRef?.getInfo(binding.noteItemID)?.title ?? l10n.t("grouptab-group-notes-untitled"));
      const icon = el(doc, "span", "gt-group-notes-icon");
      icon.appendChild(createIcon(doc, "note", 13));
      row.appendChild(icon);
      const text = el(doc, "span", "gt-group-notes-title", title);
      text.title = title;
      row.appendChild(text);
      if (!missing) {
        row.appendChild(
          button(doc, "gt-btn gt-group-notes-open", l10n.t("grouptab-group-notes-open"), () => {
            void ctx.execute("groupNotes.open", {});
          }),
        );
      }
      row.appendChild(
        button(doc, "gt-btn gt-danger gt-group-notes-unbind", l10n.t("grouptab-group-notes-unbind"), () => {
          void ctx.execute("groupNotes.unbind", {});
        }),
      );
      return row;
    },
  },
];

/**
 * Group project notes: bind an existing Zotero note or create a new one as a
 * group's project home note; shown in the group card (sidebar) with open /
 * unbind actions. Deleting the group only removes the binding.
 */
export const groupNotesFeature: FeatureModule = {
  id: "group-notes",
  name: "Group Notes",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  commands,
  menus,
  slots,
  events: [
    {
      event: "group:deleted",
      type: "on",
      handler: (payload: any) => {
        if (payload?.groupId) {
          void service?.handleGroupDeleted(payload.groupId);
        }
      },
    },
  ],
  setup(ctx: FeatureContext) {
    const groups = ctx.services.get<GroupsService>("groups");
    const tabPort = ctx.services.get<TabPort>("tabPort");
    const itemPort = ctx.services.get<ItemPort>("itemPort");
    const library = ctx.services.get<LibraryPort>("libraryPort");
    const storage = ctx.storage.namespace<GroupNotesData>("group-notes", {
      schemaVersion: 1,
      defaultData: DEFAULT_GROUP_NOTES_DATA,
    });
    itemPortRef = itemPort;
    service = new GroupNotesService({
      storage,
      groups,
      tabPort,
      itemPort,
      library,
      logger: ctx.logger,
      l10n: ctx.l10n,
    });
    const svc = service;
    ctx.services.provide("groupNotes", svc);
    ctx.disposables.addFn(() => {
      if (service === svc) {
        service = undefined;
      }
    });
    ctx.logger.info("feature.setup", "group-notes ready", { bindings: svc.list().length });
  },
};
