import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  MenuContribution,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import type { ItemPort, TabPort } from "../../core/ports";
import type { GroupsService } from "../groups-core/types";
import type { StateStore } from "../../kernel/state-store";
import type { EventBus } from "../../kernel/event-bus";
import { openChoiceModal, openTextModal } from "../../ui/modal";
import { createIcon } from "../../ui/icons";
import { GROUP_COLOR_HEX } from "../../core/domain/types";
import {
  DEFAULT_GROUP_ARCHIVE_DATA,
  GroupArchiveService,
  type GroupArchiveData,
} from "./service";

let service: GroupArchiveService | undefined;

function requireService(): GroupArchiveService {
  if (!service) {
    throw new Error("group-archive service is not ready");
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

function button(
  doc: Document,
  className: string,
  label: string,
  onClick: () => void,
): HTMLButtonElement {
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

function toast(
  ctx: { services: { tryGet<T>(id: string): T | undefined } },
  message: string,
  level: "info" | "warn" = "info",
): void {
  try {
    ctx.services.tryGet<UiContext>("ui")?.toast(message, level);
  } catch {
    // Best-effort.
  }
}

const commands: CommandContribution[] = [
  {
    id: "group.archive",
    title: "grouptab-archive-group",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      const groupId = String(args?.groupId ?? "");
      if (!windowId || !groupId) {
        throw new Error("windowId and groupId are required");
      }
      const note = typeof args?.note === "string" ? args.note : undefined;
      const result = await requireService().archive(windowId, groupId, note);
      toast(
        ctx,
        ctx.l10n.t("grouptab-archive-done", { name: result.name, count: result.archivedTabs }),
      );
      return result;
    },
  },
  {
    id: "group.unarchive",
    title: "grouptab-archive-restore",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      const archiveId = String(args?.archiveId ?? "");
      if (!windowId || !archiveId) {
        throw new Error("windowId and archiveId are required");
      }
      const result = await requireService().restore(archiveId, windowId);
      toast(
        ctx,
        ctx.l10n.t("grouptab-archive-restored", {
          name: result.name,
          opened: result.opened,
          missing: result.missing,
        }),
      );
      return result;
    },
  },
  {
    id: "group.archiveDelete",
    title: "grouptab-archive-delete",
    async run(args, ctx) {
      const archiveId = String(args?.archiveId ?? "");
      if (!archiveId) {
        throw new Error("archiveId is required");
      }
      const result = await requireService().remove(archiveId);
      toast(ctx, ctx.l10n.t("grouptab-archive-deleted", { name: result.name }));
      return result;
    },
  },
  {
    id: "group.archiveNote",
    title: "grouptab-archive-note",
    async run(args, ctx) {
      const archiveId = String(args?.archiveId ?? "");
      if (!archiveId) {
        throw new Error("archiveId is required");
      }
      const updated = await requireService().setNote(archiveId, String(args?.note ?? ""));
      toast(ctx, ctx.l10n.t("grouptab-archive-note-saved"));
      return { archiveId: updated.id, note: updated.note ?? "" };
    },
  },
  {
    id: "groupArchive.open",
    title: "grouptab-archive-open",
    palette: true,
    async run(_args, ctx) {
      ctx.services.tryGet<UiContext>("ui")?.openHub?.("group-archive");
      return true;
    },
  },
];

const menus: MenuContribution[] = [
  {
    id: "group-archive.menu.archive",
    surface: "group",
    label: "grouptab-archive-group",
    commandId: "group.archive",
    priority: 20,
    separatorBefore: true,
  },
];

const slots: SlotContribution[] = [
  {
    id: "group-archive.slot.panel",
    slot: "hub.panels",
    title: "grouptab-archive-title",
    icon: "archive",
    priority: 28,
    render(ctx) {
      const svc = requireService();
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const records = svc.list();
      const details = doc.createElement("details");
      details.className = "gt-details gt-archive";
      details.open = true;

      const summary = doc.createElement("summary");
      summary.appendChild(el(doc, "span", "gt-summary-label", l10n.t("grouptab-archive-title")));
      summary.appendChild(el(doc, "span", "gt-section-count", String(records.length)));
      details.appendChild(summary);

      const body = el(doc, "div", "gt-details-body");
      const search = doc.createElement("input");
      search.type = "search";
      search.className = "gt-archive-search";
      search.placeholder = l10n.t("grouptab-archive-search");
      body.appendChild(search);
      if (!records.length) {
        body.appendChild(el(doc, "div", "gt-empty", l10n.t("grouptab-archive-empty")));
      }
      const rows: HTMLElement[] = [];

      for (const record of records) {
        const row = el(doc, "div", "gt-archive-row");
        row.setAttribute("data-archive-id", record.id);
        row.setAttribute(
          "data-gt-search",
          [
            record.group.name,
            record.group.id,
            record.note ?? "",
            ...record.members.map((member) => member.title),
          ]
            .join(" ")
            .toLowerCase(),
        );
        rows.push(row);

        const dot = el(doc, "span", "gt-archive-dot");
        dot.style.background = GROUP_COLOR_HEX[record.group.color] ?? "#3b73d9";
        row.appendChild(dot);

        const info = el(doc, "div", "gt-archive-info");
        info.appendChild(el(doc, "div", "gt-archive-name", record.group.name));
        const date = new Date(record.archivedAt);
        let dateLabel = "";
        try {
          dateLabel = date.toLocaleDateString();
        } catch {
          dateLabel = date.toISOString().slice(0, 10);
        }
        info.appendChild(
          el(
            doc,
            "div",
            "gt-archive-meta",
            `${l10n.t("grouptab-archive-members", { count: record.members.length })} · ${dateLabel}`,
          ),
        );
        if (record.note) {
          info.appendChild(el(doc, "div", "gt-archive-note", record.note));
        }
        if (record.members.length) {
          const preview = record.members
            .slice(0, 3)
            .map((member) => member.title)
            .filter(Boolean)
            .join(" · ");
          if (preview) {
            info.appendChild(el(doc, "div", "gt-archive-preview", preview));
          }
        }
        row.appendChild(info);

        const actions = el(doc, "div", "gt-archive-actions");
        actions.appendChild(
          button(
            doc,
            "gt-btn gt-archive-note-btn",
            l10n.t(record.note ? "grouptab-archive-note-edit" : "grouptab-archive-note-add"),
            () => {
              const win = doc.defaultView;
              if (!win) {
                return;
              }
              void openTextModal(win, {
                title: l10n.t("grouptab-archive-note-title"),
                message: l10n.t("grouptab-archive-note-message"),
                initialValue: record.note ?? "",
                placeholder: l10n.t("grouptab-archive-note-placeholder"),
                confirmLabel: l10n.t("grouptab-action-save"),
                cancelLabel: l10n.t("grouptab-action-cancel"),
              }).then((value) => {
                if (value === null) {
                  return;
                }
                void Promise.resolve(
                  ctx.execute("group.archiveNote", { archiveId: record.id, note: value }),
                ).then(() => ctx.refresh?.());
              });
            },
          ),
        );
        actions.appendChild(
          button(
            doc,
            "gt-btn gt-archive-restore",
            l10n.t("grouptab-archive-restore"),
            () => {
              void Promise.resolve(ctx.execute("group.unarchive", { archiveId: record.id })).then(
                () => ctx.refresh?.(),
              );
            },
          ),
        );
        actions.appendChild(
          button(
            doc,
            "gt-btn gt-danger gt-archive-delete",
            l10n.t("grouptab-archive-delete"),
            () => {
              const win = doc.defaultView;
              if (!win) {
                return;
              }
              void openChoiceModal(win, {
                title: l10n.t("grouptab-archive-delete-confirm-title"),
                message: l10n.t("grouptab-archive-delete-confirm-message", {
                  name: record.group.name,
                }),
                options: [
                  {
                    id: "delete",
                    label: l10n.t("grouptab-archive-delete"),
                    danger: true,
                  },
                ],
                cancelLabel: l10n.t("grouptab-action-cancel"),
              }).then((choice) => {
                if (choice?.choice === "delete") {
                  void Promise.resolve(
                    ctx.execute("group.archiveDelete", { archiveId: record.id }),
                  ).then(() => ctx.refresh?.());
                }
              });
            },
          ),
        );
        row.appendChild(actions);
        body.appendChild(row);
      }

      const noMatches = el(
        doc,
        "div",
        "gt-empty gt-archive-no-matches",
        l10n.t("grouptab-archive-no-matches"),
      );
      noMatches.hidden = true;
      body.appendChild(noMatches);
      search.addEventListener("input", () => {
        const query = search.value.trim().toLowerCase();
        let visible = 0;
        for (const row of rows) {
          const haystack = row.getAttribute("data-gt-search") ?? "";
          const match = !query || haystack.includes(query);
          row.hidden = !match;
          if (match) {
            visible += 1;
          }
        }
        noMatches.hidden = visible > 0 || !query;
      });

      const hint = el(doc, "div", "gt-archive-hint", l10n.t("grouptab-archive-hint"));
      body.appendChild(hint);
      details.appendChild(body);

      const wrapper = el(doc, "div", "gt-archive-panel");
      wrapper.appendChild(details);
      return wrapper;
    },
  },
];

export const groupArchiveFeature: FeatureModule = {
  id: "group-archive",
  name: "Group Archive",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  commands,
  menus,
  slots,
  setup(ctx: FeatureContext) {
    const groups = ctx.services.get<GroupsService>("groups");
    const tabPort = ctx.services.get<TabPort>("tabPort");
    const itemPort = ctx.services.get<ItemPort>("itemPort");
    const stateStore = ctx.services.get<StateStore>("stateStore");
    const events = ctx.services.get<EventBus>("eventBus");
    const storage = ctx.storage.namespace<GroupArchiveData>("group-archive", {
      schemaVersion: 1,
      defaultData: DEFAULT_GROUP_ARCHIVE_DATA,
    });
    const svc = new GroupArchiveService({
      storage,
      stateStore,
      groups,
      tabPort,
      itemPort,
      events,
      logger: ctx.logger,
      l10n: ctx.l10n,
    });
    service = svc;
    ctx.services.provide("groupArchive", svc);
    ctx.disposables.addFn(() => {
      if (service === svc) {
        service = undefined;
      }
    });
    ctx.logger.info("feature.setup", "group-archive ready", { archived: svc.count() });
  },
};
