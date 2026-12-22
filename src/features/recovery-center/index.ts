import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import type { ItemPort, TabPort } from "../../core/ports";
import type { ScopedLogger } from "../../kernel/logger";
import type { StateStore } from "../../kernel/state-store";
import type { AppInfo } from "../diagnostics";
import type { GroupsService } from "../groups-core/types";
import {
  DEFAULT_RECOVERY_DATA,
  RecoveryService,
  isSnapshotKind,
  type HistoryEntry,
  type RecoveryData,
  type SnapshotMeta,
} from "./service";

let service: RecoveryService | undefined;
let crashAtStartup = false;
let crashToastShown = false;
let markerPath: string | undefined;
let logRef: ScopedLogger | undefined;
let l10nRef: FeatureContext["l10n"] | undefined;
let uiRef: UiContext | undefined;
let limitRef = 20;

function requireService(): RecoveryService {
  if (!service) {
    throw new Error("recovery-center service is not ready");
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

function formatTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleString();
  } catch {
    return String(timestamp);
  }
}

async function removeMarker(): Promise<void> {
  if (!markerPath || typeof IOUtils === "undefined") {
    return;
  }
  try {
    await IOUtils.remove(markerPath, { ignoreAbsent: true });
  } catch (error) {
    logRef?.warn("recovery.marker_remove_failed", String(error));
  }
}

function historyTitle(entry: HistoryEntry): string {
  if (entry.kind === "workspace-open") {
    return entry.workspaceName;
  }
  return entry.group.name;
}

function historySearchText(entry: HistoryEntry, l10n: FeatureContext["l10n"]): string {
  const kindLabel = l10n.t(`grouptab-recovery-kind-${entry.kind}`);
  if (entry.kind === "workspace-open") {
    return `${kindLabel} ${entry.workspaceName} ${entry.workspaceId}`.toLowerCase();
  }
  const names = entry.entries.map((item) => item.descriptor.title).join(" ");
  return `${kindLabel} ${entry.group.name} ${names}`.toLowerCase();
}

const commands: CommandContribution[] = [
  {
    id: "recovery.snapshot",
    title: "grouptab-recovery-snapshot-now",
    palette: true,
    async run(args, ctx) {
      const svc = requireService();
      const kind = isSnapshotKind(args?.kind) ? args.kind : "manual";
      const label = typeof args?.label === "string" ? args.label : undefined;
      const meta = await svc.capture(kind, label);
      if (!meta) {
        throw new Error("snapshot failed");
      }
      ctx.services
        .tryGet<UiContext>("ui")
        ?.toast(ctx.l10n.t("grouptab-recovery-snapshot-saved"), "info");
      return meta;
    },
  },
  {
    id: "recovery.restoreSnapshot",
    title: "grouptab-recovery-restore",
    async run(args, ctx) {
      const svc = requireService();
      const id = String(args?.id ?? "");
      if (!id) {
        throw new Error("snapshot id is required");
      }
      const result = await svc.restore(id);
      ctx.services.tryGet<UiContext>("ui")?.toast(
        ctx.l10n.t("grouptab-recovery-restored", {
          groups: result.groups,
          bindings: result.bindings,
        }),
        "info",
      );
      return result;
    },
  },
  {
    id: "recovery.removeSnapshot",
    title: "grouptab-recovery-remove",
    async run(args, ctx) {
      const svc = requireService();
      const id = String(args?.id ?? "");
      const ok = await svc.remove(id);
      if (ok) {
        ctx.services
          .tryGet<UiContext>("ui")
          ?.toast(ctx.l10n.t("grouptab-recovery-removed-snapshot"), "info");
      }
      return ok;
    },
  },
  {
    id: "recovery.restoreHistory",
    title: "grouptab-recovery-restore",
    async run(args, ctx) {
      const svc = requireService();
      const entryId = String(args?.entryId ?? "");
      const entry = svc.listHistory().find((item) => item.id === entryId);
      if (!entry) {
        throw new Error("History entry not found");
      }
      const ui = ctx.services.tryGet<UiContext>("ui");
      if (entry.kind === "workspace-open") {
        const result = await ui?.execute("workspace.open", {
          id: entry.workspaceId,
          windowId: args?.windowId ?? entry.windowId,
          mode: args?.mode === "replace" ? "replace" : "append",
        });
        if (!result || !result.ok) {
          throw new Error(result?.error ?? "workspaces module is unavailable");
        }
        return { kind: "workspace-open", restored: 1, missing: 0 };
      }
      const result = await svc.restoreHistory(entryId);
      ui?.toast(
        ctx.l10n.t("grouptab-recovery-restored-group", { count: result.restored }),
        "info",
      );
      return result;
    },
  },
  {
    id: "recovery.removeHistory",
    title: "grouptab-recovery-remove",
    async run(args, ctx) {
      const svc = requireService();
      const entryId = String(args?.entryId ?? "");
      const ok = await svc.removeHistory(entryId);
      if (ok) {
        ctx.services.tryGet<UiContext>("ui")?.toast(ctx.l10n.t("grouptab-recovery-removed"), "info");
      }
      return ok;
    },
  },
  {
    id: "recovery.clearHistory",
    title: "grouptab-recovery-clear-history",
    async run(_args, ctx) {
      await requireService().clearHistory();
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return true;
    },
  },
  {
    id: "recovery.setLimit",
    title: "grouptab-recovery-snapshot-limit",
    async run(args, ctx) {
      const limit = Math.max(1, Math.min(200, Math.round(Number(args?.limit))));
      if (!Number.isFinite(limit)) {
        throw new Error("Invalid snapshot limit");
      }
      const manager = ctx.services.tryGet<{ getContext?: (id: string) => any }>("features");
      manager?.getContext?.("recovery-center")?.settings?.set("snapshotLimit", limit);
      limitRef = limit;
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return limit;
    },
  },
];

const slots: SlotContribution[] = [
  {
    id: "recovery-center.slot.panel",
    slot: "hub.panels",
    title: "grouptab-recovery-title",
    icon: "history",
    priority: 15,
    render(ctx) {
      const svc = requireService();
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const snapshots = svc.list();
      const history = svc.listHistory();
      const details = doc.createElement("details");
      details.className = "gt-details gt-recovery";

      const summary = doc.createElement("summary");
      const label = el(doc, "span", "gt-summary-label", l10n.t("grouptab-recovery-title"));
      summary.appendChild(label);
      summary.appendChild(
        el(doc, "span", "gt-section-count", String(snapshots.length + history.length)),
      );
      details.appendChild(summary);

      const body = el(doc, "div", "gt-details-body");

      if (svc.hasCrash()) {
        body.appendChild(el(doc, "div", "gt-recovery-crash", l10n.t("grouptab-recovery-crash-notice")));
      }

      const toolbar = el(doc, "div", "gt-section-actions");
      toolbar.appendChild(
        button(doc, "gt-btn gt-recovery-snapshot-btn", l10n.t("grouptab-recovery-snapshot-now"), () => {
          void ctx.execute("recovery.snapshot", { kind: "manual" });
        }),
      );
      const limitSelect = doc.createElement("select");
      limitSelect.className = "gt-select gt-recovery-limit";
      limitSelect.title = l10n.t("grouptab-recovery-snapshot-limit");
      const currentLimit = limitRef;
      for (const optionValue of [10, 20, 50, 100]) {
        const option = doc.createElement("option");
        option.value = String(optionValue);
        option.textContent = `${l10n.t("grouptab-recovery-snapshot-limit")} ${optionValue}`;
        option.selected = optionValue === currentLimit;
        limitSelect.appendChild(option);
      }
      limitSelect.addEventListener("change", () => {
        void ctx.execute("recovery.setLimit", { limit: Number(limitSelect.value) });
      });
      toolbar.appendChild(limitSelect);
      body.appendChild(toolbar);

      const search = doc.createElement("input");
      search.type = "search";
      search.className = "gt-recovery-search";
      search.placeholder = l10n.t("grouptab-recovery-search");
      body.appendChild(search);

      const rows: HTMLElement[] = [];
      const addRow = (row: HTMLElement, text: string): void => {
        row.className = "gt-recovery-row";
        row.setAttribute("data-gt-search", text.toLowerCase());
        rows.push(row);
      };

      body.appendChild(el(doc, "div", "gt-recovery-subtitle", l10n.t("grouptab-recovery-snapshots")));
      const snapshotList = el(doc, "div", "gt-recovery-list gt-recovery-snapshots");
      if (!snapshots.length) {
        snapshotList.appendChild(el(doc, "div", "gt-empty", l10n.t("grouptab-recovery-empty")));
      }
      for (const meta of snapshots) {
        snapshotList.appendChild(renderSnapshotRow(doc, l10n, ctx, meta, addRow));
      }
      body.appendChild(snapshotList);

      body.appendChild(el(doc, "div", "gt-recovery-subtitle", l10n.t("grouptab-recovery-history")));
      const historyList = el(doc, "div", "gt-recovery-list gt-recovery-history");
      if (!history.length) {
        historyList.appendChild(el(doc, "div", "gt-empty", l10n.t("grouptab-recovery-empty")));
      }
      for (const entry of history) {
        historyList.appendChild(renderHistoryRow(doc, l10n, ctx, entry, addRow));
      }
      body.appendChild(historyList);

      const noMatches = el(doc, "div", "gt-empty gt-recovery-no-matches", l10n.t("grouptab-recovery-no-matches"));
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

      if (history.length) {
        const clearRow = el(doc, "div", "gt-section-actions");
        clearRow.appendChild(
          button(doc, "gt-btn gt-danger", l10n.t("grouptab-recovery-clear-history"), () => {
            void ctx.execute("recovery.clearHistory", {});
          }),
        );
        body.appendChild(clearRow);
      }

      details.appendChild(body);
      return details;
    },
  },
];

function renderSnapshotRow(
  doc: Document,
  l10n: FeatureContext["l10n"],
  ctx: any,
  meta: SnapshotMeta,
  addRow: (row: HTMLElement, text: string) => void,
): HTMLElement {
  const row = doc.createElement("div");
  const main = el(doc, "div", "gt-recovery-main");
  const title = el(doc, "div", "gt-recovery-title");
  title.appendChild(el(doc, "span", "gt-recovery-kind", l10n.t(`grouptab-recovery-kind-${meta.kind}`)));
  title.appendChild(doc.createTextNode(meta.label || formatTime(meta.createdAt)));
  main.appendChild(title);
  main.appendChild(
    el(
      doc,
      "div",
      "gt-recovery-meta",
      `${l10n.t("grouptab-recovery-summary", {
        groups: meta.groups,
        bindings: meta.bindings,
      })} · ${formatTime(meta.createdAt)}`,
    ),
  );
  row.appendChild(main);
  const actions = el(doc, "div", "gt-recovery-actions");
  actions.appendChild(
    button(doc, "gt-btn gt-recovery-restore", l10n.t("grouptab-recovery-restore"), () => {
      void ctx.execute("recovery.restoreSnapshot", { id: meta.id });
    }),
  );
  actions.appendChild(
    button(doc, "gt-btn gt-danger gt-recovery-remove", l10n.t("grouptab-recovery-remove"), () => {
      void ctx.execute("recovery.removeSnapshot", { id: meta.id });
    }),
  );
  row.appendChild(actions);
  addRow(
    row,
    `${l10n.t(`grouptab-recovery-kind-${meta.kind}`)} ${meta.label ?? ""} ${meta.id} snapshot`,
  );
  return row;
}

function renderHistoryRow(
  doc: Document,
  l10n: FeatureContext["l10n"],
  ctx: any,
  entry: HistoryEntry,
  addRow: (row: HTMLElement, text: string) => void,
): HTMLElement {
  const row = doc.createElement("div");
  const main = el(doc, "div", "gt-recovery-main");
  const title = el(doc, "div", "gt-recovery-title");
  title.appendChild(el(doc, "span", "gt-recovery-kind", l10n.t(`grouptab-recovery-kind-${entry.kind}`)));
  title.appendChild(doc.createTextNode(historyTitle(entry)));
  main.appendChild(title);
  const metaText =
    entry.kind === "workspace-open"
      ? formatTime(entry.at)
      : `${entry.entries.length} tabs · ${formatTime(entry.at)}`;
  main.appendChild(el(doc, "div", "gt-recovery-meta", metaText));
  row.appendChild(main);
  const actions = el(doc, "div", "gt-recovery-actions");
  actions.appendChild(
    button(doc, "gt-btn gt-recovery-restore", l10n.t("grouptab-recovery-restore-group"), () => {
      void ctx.execute("recovery.restoreHistory", { entryId: entry.id });
    }),
  );
  actions.appendChild(
    button(doc, "gt-btn gt-danger gt-recovery-remove", l10n.t("grouptab-recovery-remove"), () => {
      void ctx.execute("recovery.removeHistory", { entryId: entry.id });
    }),
  );
  row.appendChild(actions);
  addRow(row, historySearchText(entry, l10n));
  return row;
}

/**
 * Recovery center: snapshots (manual / auto / pre-open / pre-restore /
 * shutdown), crash detection, and selective restore of closed/deleted groups
 * and opened workspaces. Exposes the `snapshots` service for other features.
 */
export const recoveryCenterFeature: FeatureModule = {
  id: "recovery-center",
  name: "Recovery Center",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  settings: [
    {
      key: "snapshotLimit",
      type: "number",
      default: 20,
      label: "grouptab-recovery-snapshot-limit",
    },
    {
      key: "autoMinutes",
      type: "number",
      default: 5,
      label: "grouptab-recovery-kind-auto",
    },
  ],
  commands,
  slots,
  events: [
    {
      event: "app:ready",
      type: "on",
      handler: () => {
        if (!crashAtStartup || crashToastShown || !l10nRef || !service) {
          return;
        }
        crashToastShown = true;
        uiRef?.toast(l10nRef.t("grouptab-recovery-crash-toast"), "warn");
        logRef?.warn("recovery.crash_toast", "Crash notice shown to user");
      },
    },
    {
      event: "group:beforeClose",
      type: "on",
      handler: (payload: any) => {
        if (payload?.groupId && payload?.windowId) {
          service?.recordGroupClose(payload.windowId, payload.groupId);
        }
      },
    },
    {
      event: "group:beforeDelete",
      type: "on",
      handler: (payload: any) => {
        if (payload?.groupId && payload?.force !== true) {
          service?.recordGroupDelete(payload.groupId);
        }
      },
    },
    {
      event: "workspace:opened",
      type: "on",
      handler: (payload: any) => {
        if (payload?.workspaceId) {
          service?.recordWorkspaceOpen(payload);
        }
      },
    },
    {
      event: "app:shutdown",
      type: "on",
      handler: async () => {
        if (service) {
          await service.capture("shutdown");
        }
        await removeMarker();
        logRef?.info("recovery.clean_exit", "Clean shutdown recorded");
      },
    },
  ],
  async setup(ctx: FeatureContext) {
    const stateStore = ctx.services.get<StateStore>("stateStore");
    const groups = ctx.services.get<GroupsService>("groups");
    const tabPort = ctx.services.get<TabPort>("tabPort");
    const itemPort = ctx.services.get<ItemPort>("itemPort");
    const appInfo = ctx.services.tryGet<AppInfo>("appInfo");
    const storage = ctx.storage.namespace<RecoveryData>("recovery-center", {
      schemaVersion: 1,
      defaultData: DEFAULT_RECOVERY_DATA,
    });
    logRef = ctx.logger;
    l10nRef = ctx.l10n;
    uiRef = ctx.services.tryGet<UiContext>("ui") ?? ctx.ui;
    crashToastShown = false;
    const initialLimit = Number(ctx.settings.get("snapshotLimit"));
    limitRef = Number.isFinite(initialLimit) && initialLimit > 0 ? initialLimit : 20;
    ctx.disposables.add(
      ctx.settings.subscribe("snapshotLimit", (value) => {
        const next = Number(value);
        if (Number.isFinite(next) && next > 0) {
          limitRef = next;
        }
      }),
    );
    service = new RecoveryService({
      storage,
      stateStore,
      groups,
      tabPort,
      itemPort,
      logger: ctx.logger,
      l10n: ctx.l10n,
      limit: () => limitRef,
    });
    const svc = service;
    ctx.services.provide("snapshots", svc);
    ctx.services.provide("recovery", svc);
    ctx.disposables.addFn(() => {
      if (service === svc) {
        service = undefined;
      }
    });

    // Crash marker: a leftover session file means the previous run did not
    // reach the clean-shutdown hook.
    markerPath =
      appInfo?.baseDir && typeof PathUtils !== "undefined"
        ? PathUtils.join(appInfo.baseDir, "session.json")
        : undefined;
    crashAtStartup = false;
    if (markerPath && typeof IOUtils !== "undefined") {
      try {
        if (await IOUtils.exists(markerPath)) {
          crashAtStartup = true;
          await svc.setCrash(Date.now());
          ctx.logger.warn("recovery.crash_detected", "Previous session did not exit cleanly");
        } else {
          await svc.setCrash(undefined);
        }
        await IOUtils.writeUTF8(
          markerPath,
          `${JSON.stringify({ startedAt: Date.now(), version: appInfo?.version ?? "" })}\n`,
        );
      } catch (error) {
        ctx.logger.warn("recovery.marker_failed", "Session marker could not be updated", {
          error: String(error),
        });
      }
    }

    // Auto snapshots: debounce state changes and capture at most once per
    // configured interval.
    let lastAutoAt = Date.now();
    let autoTimer: ReturnType<typeof setTimeout> | undefined;
    const autoSub = stateStore.subscribe(() => {
      if (autoTimer !== undefined) {
        clearTimeout(autoTimer);
      }
      autoTimer = setTimeout(() => {
        autoTimer = undefined;
        const minutes = Number(ctx.settings.get("autoMinutes"));
        const interval = (Number.isFinite(minutes) && minutes > 0 ? minutes : 5) * 60000;
        if (Date.now() - lastAutoAt >= interval) {
          lastAutoAt = Date.now();
          void service?.capture("auto");
        }
      }, 4000);
    });
    ctx.disposables.addFn(() => {
      if (autoTimer !== undefined) {
        clearTimeout(autoTimer);
        autoTimer = undefined;
      }
      autoSub.dispose();
    });

    ctx.logger.info("feature.setup", "recovery-center ready", {
      crashAtStartup,
      snapshots: svc.list().length,
      history: svc.listHistory().length,
    });
  },
};
