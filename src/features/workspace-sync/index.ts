import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import type { TabPort } from "../../core/ports";
import type { WorkspaceService } from "../workspaces/service";
import type { EventBus } from "../../kernel/event-bus";
import { openTextModal } from "../../ui/modal";
import {
  DEFAULT_WORKSPACE_SYNC_DATA,
  WorkspaceSyncService,
  type WorkspaceSyncData,
} from "./service";

let service: WorkspaceSyncService | undefined;

function requireService(): WorkspaceSyncService {
  if (!service) {
    throw new Error("workspace-sync service is not ready");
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

function suggestedFolder(): string {
  try {
    const zotero = (globalThis as any).Zotero;
    const pathUtils = (globalThis as any).PathUtils;
    const dataDir = zotero?.DataDirectory?.dir;
    if (dataDir && pathUtils?.join) {
      return pathUtils.join(dataDir, "group-tab-sync");
    }
  } catch {
    // Ignore.
  }
  return "";
}

function formatTime(timestamp: number | undefined, fallback: string): string {
  if (!timestamp) {
    return fallback;
  }
  try {
    return new Date(timestamp).toLocaleString();
  } catch {
    return new Date(timestamp).toISOString();
  }
}

const commands: CommandContribution[] = [
  {
    id: "sync.now",
    title: "grouptab-sync-now",
    palette: true,
    async run(args, ctx) {
      const result = await requireService().syncNow();
      toast(
        ctx,
        ctx.l10n.t("grouptab-sync-done", {
          pulled: result.pulled,
          pushed: result.pushed,
          deleted: result.deleted,
          conflicts: result.conflicts,
        }),
        result.conflicts ? "warn" : "info",
      );
      return result;
    },
  },
  {
    id: "sync.configure",
    title: "grouptab-sync-configure",
    palette: true,
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      const win = windowId
        ? ctx.services.get<TabPort>("tabPort").getWindow(windowId)
        : undefined;
      if (!win) {
        return false;
      }
      const svc = requireService();
      const current = svc.status();
      const folder = await openTextModal(win, {
        title: ctx.l10n.t("grouptab-sync-configure-title"),
        message: ctx.l10n.t("grouptab-sync-configure-message"),
        initialValue: current.folder || suggestedFolder(),
        placeholder: suggestedFolder(),
        confirmLabel: ctx.l10n.t("grouptab-action-save"),
        cancelLabel: ctx.l10n.t("grouptab-action-cancel"),
      });
      if (folder === null) {
        return false;
      }
      await svc.setFolder(folder);
      toast(
        ctx,
        folder
          ? ctx.l10n.t("grouptab-sync-configured", { folder })
          : ctx.l10n.t("grouptab-sync-not-configured"),
      );
      return true;
    },
  },
  {
    id: "sync.resolveConflict",
    title: "grouptab-sync-resolve-conflict",
    async run(args, ctx) {
      const workspaceId = String(args?.workspaceId ?? "");
      const choice = String(args?.choice ?? "") as "local" | "remote" | "both";
      if (!workspaceId || !["local", "remote", "both"].includes(choice)) {
        throw new Error("workspaceId and choice (local|remote|both) are required");
      }
      await requireService().resolveConflict(workspaceId, choice);
      toast(ctx, ctx.l10n.t("grouptab-sync-resolve-done"));
      return true;
    },
  },
];

function renderConflictRow(
  doc: Document,
  l10n: any,
  ctx: any,
  conflict: any,
): HTMLElement {
  const row = el(doc, "div", "gt-sync-conflict");
  row.setAttribute("data-sync-workspace-id", conflict.workspaceId);
  row.setAttribute("data-sync-kind", conflict.kind);
  const info = el(doc, "div", "gt-sync-conflict-info");
  const messageKey =
    conflict.kind === "local-deleted-remote-modified"
      ? "grouptab-sync-conflict-localDeleted"
      : conflict.kind === "remote-deleted-local-modified"
        ? "grouptab-sync-conflict-remoteDeleted"
        : "grouptab-sync-conflict-both";
  info.appendChild(
    el(doc, "div", "gt-sync-conflict-name", l10n.t(messageKey, { name: conflict.name })),
  );
  row.appendChild(info);
  const actions = el(doc, "div", "gt-sync-conflict-actions");
  const resolve = (choice: "local" | "remote" | "both"): void => {
    void Promise.resolve(
      ctx.execute("sync.resolveConflict", { workspaceId: conflict.workspaceId, choice }),
    ).then(() => ctx.refresh?.());
  };
  actions.appendChild(
    button(doc, "gt-btn gt-sync-keep-local", l10n.t("grouptab-sync-keepLocal"), () =>
      resolve("local"),
    ),
  );
  actions.appendChild(
    button(doc, "gt-btn gt-sync-use-remote", l10n.t("grouptab-sync-useRemote"), () =>
      resolve("remote"),
    ),
  );
  if (conflict.kind === "both-modified") {
    actions.appendChild(
      button(doc, "gt-btn gt-sync-keep-both", l10n.t("grouptab-sync-keepBoth"), () =>
        resolve("both"),
      ),
    );
  }
  row.appendChild(actions);
  return row;
}

const slots: SlotContribution[] = [
  {
    id: "workspace-sync.slot.panel",
    slot: "hub.panels",
    title: "grouptab-sync-title",
    icon: "sync",
    priority: 27,
    render(ctx) {
      const svc = requireService();
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const status: WorkspaceSyncData = svc.status();
      const details = doc.createElement("details");
      details.className = "gt-details gt-sync";
      details.open = true;
      const summary = doc.createElement("summary");
      summary.appendChild(el(doc, "span", "gt-summary-label", l10n.t("grouptab-sync-title")));
      summary.appendChild(
        el(doc, "span", "gt-section-count", String(status.conflicts.length)),
      );
      details.appendChild(summary);

      const body = el(doc, "div", "gt-details-body");
      const folderRow = el(doc, "div", "gt-sync-folder");
      folderRow.appendChild(el(doc, "span", "gt-sync-folder-label", l10n.t("grouptab-sync-folder")));
      folderRow.appendChild(
        el(
          doc,
          "code",
          "gt-sync-folder-path",
          status.folder || l10n.t("grouptab-sync-not-configured"),
        ),
      );
      body.appendChild(folderRow);

      const stats = el(doc, "div", "gt-sync-stats");
      stats.appendChild(
        el(
          doc,
          "span",
          "gt-sync-last",
          l10n.t("grouptab-sync-last", {
            time: formatTime(status.lastSyncAt, l10n.t("grouptab-sync-never")),
          }),
        ),
      );
      stats.appendChild(
        el(
          doc,
          "span",
          "gt-sync-base-count",
          l10n.t("grouptab-sync-base-count", { count: Object.keys(status.base).length }),
        ),
      );
      body.appendChild(stats);

      const toolbar = el(doc, "div", "gt-section-actions gt-sync-actions");
      toolbar.appendChild(
        button(doc, "gt-btn gt-primary gt-sync-now", l10n.t("grouptab-sync-now"), () => {
          void Promise.resolve(ctx.execute("sync.now", {})).then(() => ctx.refresh?.());
        }),
      );
      toolbar.appendChild(
        button(
          doc,
          "gt-btn gt-sync-configure",
          l10n.t("grouptab-sync-configure"),
          () => {
            void Promise.resolve(ctx.execute("sync.configure", {})).then(() => ctx.refresh?.());
          },
        ),
      );
      body.appendChild(toolbar);
      body.appendChild(el(doc, "div", "gt-sync-hint", l10n.t("grouptab-sync-hint")));

      body.appendChild(
        el(doc, "div", "gt-sync-conflicts-title", l10n.t("grouptab-sync-conflicts")),
      );
      if (!status.conflicts.length) {
        body.appendChild(el(doc, "div", "gt-empty", l10n.t("grouptab-sync-no-conflicts")));
      } else {
        const list = el(doc, "div", "gt-sync-conflicts");
        for (const conflict of status.conflicts) {
          list.appendChild(renderConflictRow(doc, l10n, ctx, conflict));
        }
        body.appendChild(list);
      }
      details.appendChild(body);
      const wrapper = el(doc, "div", "gt-sync-panel");
      wrapper.appendChild(details);
      return wrapper;
    },
  },
];

export const workspaceSyncFeature: FeatureModule = {
  id: "workspace-sync",
  name: "Workspace Sync",
  version: "0.1.0",
  requires: ["workspaces"],
  enabledByDefault: true,
  commands,
  slots,
  setup(ctx: FeatureContext) {
    const workspaces = ctx.services.get<WorkspaceService>("workspaces");
    const events = ctx.services.get<EventBus>("eventBus");
    const storage = ctx.storage.namespace<WorkspaceSyncData>("workspace-sync", {
      schemaVersion: 1,
      defaultData: DEFAULT_WORKSPACE_SYNC_DATA,
    });
    const svc = new WorkspaceSyncService({
      storage,
      workspaces,
      events,
      logger: ctx.logger,
      l10n: ctx.l10n,
    });
    service = svc;
    ctx.services.provide("workspaceSync", svc);
    ctx.disposables.addFn(() => {
      if (service === svc) {
        service = undefined;
      }
    });
    ctx.logger.info("feature.setup", "workspace-sync ready", {
      folder: svc.status().folder,
    });
  },
};
