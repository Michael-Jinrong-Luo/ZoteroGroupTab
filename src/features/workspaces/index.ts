import type {
  CommandContribution,
  CommandRunContext,
  FeatureContext,
  FeatureModule,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import { isCancelledError } from "../../kernel/errors";
import { matchesPaletteQuery, type PaletteItem, type PaletteService } from "../../core/palette";
import type { TabPort } from "../../core/ports";
import type { ScopedLogger } from "../../kernel/logger";
import type { AppInfo } from "../diagnostics";
import type { GroupsService } from "../groups-core/types";
import type { SnapshotService } from "../recovery-center/service";
import { openChoiceModal } from "../../ui/modal";
import {
  DEFAULT_WORKSPACES_DATA,
  WorkspaceService,
  type Workspace,
  type WorkspacesData,
} from "./service";

type OpenMode = "ask" | "replace" | "append";
const OPEN_MODES: readonly OpenMode[] = ["ask", "replace", "append"];

let service: WorkspaceService | undefined;
let l10nRef: FeatureContext["l10n"] | undefined;
let tabPortRef: TabPort | undefined;
let logRef: ScopedLogger | undefined;
let uiRef: UiContext | undefined;
let openModeRef: OpenMode = "ask";

function requireService(): WorkspaceService {
  if (!service) {
    throw new Error("workspaces service is not ready");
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

async function runWithToast<T>(ctx: CommandRunContext, fn: () => Promise<T>): Promise<T> {
  const ui = ctx.services.tryGet<UiContext>("ui");
  try {
    return await fn();
  } catch (error) {
    if (isCancelledError(error)) {
      ui?.toast(ctx.l10n.t("grouptab-error-cancelled", { reason: error.reason }), "warn");
    } else {
      const reason = error instanceof Error ? error.message : String(error);
      ui?.toast(ctx.l10n.t("grouptab-error-command-failed", { reason }), "error");
    }
    throw error;
  }
}

function setOpenMode(ctx: CommandRunContext, mode: OpenMode): void {
  const manager = ctx.services.tryGet<{ getContext?: (id: string) => any }>("features");
  manager?.getContext?.("workspaces")?.settings?.set("openMode", mode);
  openModeRef = mode;
  ctx.services.tryGet<UiContext>("ui")?.refresh();
}

const commands: CommandContribution[] = [
  {
    id: "workspace.save",
    title: "grouptab-workspace-save",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const workspace = await runWithToast(ctx, () =>
        requireService().saveFromWindow(windowId, args?.name),
      );
      ctx.services.tryGet<UiContext>("ui")?.toast(
        ctx.l10n.t("grouptab-workspace-saved", { name: workspace.name }),
        "info",
      );
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return workspace;
    },
  },
  {
    id: "workspace.update",
    title: "grouptab-workspace-update",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const workspace = await runWithToast(ctx, () =>
        requireService().updateFromWindow(String(args?.id ?? ""), windowId),
      );
      ctx.services.tryGet<UiContext>("ui")?.toast(
        ctx.l10n.t("grouptab-workspace-updated", { name: workspace.name }),
        "info",
      );
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return workspace;
    },
  },
  {
    id: "workspace.rename",
    title: "grouptab-workspace-rename",
    async run(args, ctx) {
      const workspace = await runWithToast(ctx, () =>
        requireService().rename(String(args?.id ?? ""), String(args?.name ?? "")),
      );
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return workspace;
    },
  },
  {
    id: "workspace.delete",
    title: "grouptab-workspace-delete",
    async run(args, ctx) {
      const ok = await runWithToast(ctx, () => requireService().remove(String(args?.id ?? "")));
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return ok;
    },
  },
  {
    id: "workspace.open",
    title: "grouptab-workspace-open",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const id = String(args?.id ?? "");
      const requested = args?.mode;
      const mode: "replace" | "append" =
        requested === "replace" || requested === "append"
          ? requested
          : openModeRef === "replace"
            ? "replace"
            : "append";
      const result = await runWithToast(ctx, () => requireService().open(id, windowId, mode));
      const ui = ctx.services.tryGet<UiContext>("ui");
      ui?.toast(
        ctx.l10n.t("grouptab-workspace-opened", {
          name: result.workspaceName,
          groups: result.groups,
          tabs: result.opened,
        }),
        "info",
      );
      if (result.missing > 0) {
        ui?.toast(ctx.l10n.t("grouptab-workspace-missing", { count: result.missing }), "warn");
      }
      ui?.refresh();
      return result;
    },
  },
  {
    id: "workspace.export",
    title: "grouptab-workspace-export",
    async run(args, ctx) {
      const ui = ctx.services.tryGet<UiContext>("ui");
      try {
        const path = await requireService().exportWorkspace(String(args?.id ?? ""));
        ui?.toast(ctx.l10n.t("grouptab-workspace-exported", { path }), "info");
        return { path };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        ctx.logger.warn("workspace.export_failed", "Workspace export failed", { error: reason });
        ui?.toast(ctx.l10n.t("grouptab-workspace-export-failed"), "error");
        throw error;
      }
    },
  },
  {
    id: "workspace.import",
    title: "grouptab-workspace-import",
    async run(args, ctx) {
      const ui = ctx.services.tryGet<UiContext>("ui");
      try {
        const workspace = await requireService().importWorkspace({
          json: typeof args?.json === "string" ? args.json : undefined,
          path: typeof args?.path === "string" ? args.path : undefined,
        });
        ui?.toast(ctx.l10n.t("grouptab-workspace-imported", { name: workspace.name }), "info");
        ui?.refresh();
        return workspace;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        ctx.logger.warn("workspace.import_failed", "Workspace import failed", { error: reason });
        ui?.toast(ctx.l10n.t("grouptab-workspace-import-failed", { reason }), "error");
        throw error;
      }
    },
  },
  {
    id: "workspace.setOpenMode",
    title: "grouptab-workspace-open-mode",
    async run(args, ctx) {
      const mode = args?.mode;
      if (mode !== "ask" && mode !== "replace" && mode !== "append") {
        throw new Error(`Invalid open mode: ${String(mode)}`);
      }
      setOpenMode(ctx, mode);
      return mode;
    },
  },
  {
    id: "workspace.exportShared",
    title: "grouptab-workspace-export-shared",
    async run(args, ctx) {
      const ui = ctx.services.tryGet<UiContext>("ui");
      try {
        const path = await requireService().exportSharedWorkspace(String(args?.id ?? ""));
        ui?.toast(ctx.l10n.t("grouptab-workspace-shared-exported", { path }), "info");
        return { path };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        ctx.logger.warn("workspace.shared_export_failed", "Shared workspace export failed", {
          error: reason,
        });
        ui?.toast(ctx.l10n.t("grouptab-workspace-shared-export-failed"), "error");
        throw error;
      }
    },
  },
  {
    id: "workspace.importShared",
    title: "grouptab-workspace-import-shared",
    async run(args, ctx) {
      const ui = ctx.services.tryGet<UiContext>("ui");
      try {
        const workspace = await requireService().importSharedWorkspace({
          json: typeof args?.json === "string" ? args.json : undefined,
          path: typeof args?.path === "string" ? args.path : undefined,
        });
        ui?.toast(
          ctx.l10n.t("grouptab-workspace-shared-imported", { name: workspace.name }),
          "info",
        );
        ui?.refresh();
        return workspace;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        ctx.logger.warn("workspace.shared_import_failed", "Shared workspace import failed", {
          error: reason,
        });
        ui?.toast(
          ctx.l10n.t("grouptab-workspace-shared-import-failed", { reason }),
          "error",
        );
        throw error;
      }
    },
  },
];

function readFileText(doc: Document, file: File): Promise<string> {
  if (typeof (file as any).text === "function") {
    return (file as any).text();
  }
  return new Promise((resolve, reject) => {
    const Reader = (doc.defaultView as any)?.FileReader;
    if (!Reader) {
      reject(new Error("FileReader is unavailable"));
      return;
    }
    const reader = new Reader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsText(file);
  });
}

function renderWorkspaceRow(
  doc: Document,
  l10n: FeatureContext["l10n"],
  ctx: any,
  workspace: Workspace,
): HTMLElement {
  const row = el(doc, "div", "gt-ws-row");
  row.setAttribute("data-workspace-id", workspace.id);
  const main = el(doc, "div", "gt-ws-main");
  const name = el(doc, "div", "gt-ws-name", workspace.name);
  if (workspace.readOnly) {
    name.appendChild(doc.createTextNode(" "));
    name.appendChild(
      el(doc, "span", "gt-ws-readonly-badge", l10n.t("grouptab-workspace-readonly-badge")),
    );
  }
  main.appendChild(name);
  const tabCount = workspace.groups.reduce((sum, group) => sum + group.tabs.length, 0);
  main.appendChild(
    el(
      doc,
      "div",
      "gt-ws-meta",
      l10n.t("grouptab-workspace-counts", { groups: workspace.groups.length, tabs: tabCount }),
    ),
  );
  row.appendChild(main);

  const actions = el(doc, "div", "gt-ws-actions");
  actions.appendChild(
    button(doc, "gt-btn gt-primary gt-ws-open", l10n.t("grouptab-workspace-open"), () => {
      void handleOpen(doc, l10n, ctx, workspace);
    }),
  );
  if (!workspace.readOnly) {
  actions.appendChild(
    button(doc, "gt-btn gt-ws-update", l10n.t("grouptab-workspace-update"), () => {
      void ctx.execute("workspace.update", { id: workspace.id });
    }),
  );
  actions.appendChild(
    button(doc, "gt-btn gt-ws-rename", l10n.t("grouptab-workspace-rename"), () => {
      if (row.querySelector(".gt-ws-rename-input")) {
        return;
      }
      const input = doc.createElement("input");
      input.type = "text";
      input.className = "gt-ws-rename-input";
      input.value = workspace.name;
      name.hidden = true;
      main.insertBefore(input, name);
      input.focus();
      input.select();
      let finished = false;
      const commit = (save: boolean): void => {
        if (finished) {
          return;
        }
        finished = true;
        const next = input.value.trim();
        input.remove();
        name.hidden = false;
        if (save && next && next !== workspace.name) {
          void ctx.execute("workspace.rename", { id: workspace.id, name: next });
        }
      };
      input.addEventListener("keydown", (event: KeyboardEvent) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          commit(false);
        }
      });
      input.addEventListener("blur", () => commit(true));
    }),
  );
  }
  actions.appendChild(
    button(doc, "gt-btn gt-ws-export", l10n.t("grouptab-workspace-export"), () => {
      void ctx.execute("workspace.export", { id: workspace.id });
    }),
  );
  actions.appendChild(
    button(
      doc,
      "gt-btn gt-ws-export-shared",
      l10n.t("grouptab-workspace-export-shared"),
      () => {
        void ctx.execute("workspace.exportShared", { id: workspace.id });
      },
    ),
  );
  actions.appendChild(
    button(doc, "gt-btn gt-danger gt-ws-delete", l10n.t("grouptab-workspace-delete"), () => {
      void ctx.execute("workspace.delete", { id: workspace.id });
    }),
  );
  row.appendChild(actions);
  return row;
}

async function handleOpen(
  doc: Document,
  l10n: FeatureContext["l10n"],
  ctx: any,
  workspace: Workspace,
): Promise<void> {
  const windowId = ctx.windowId as string;
  if (openModeRef !== "ask") {
    await ctx.execute("workspace.open", { id: workspace.id, mode: openModeRef });
    return;
  }
  const win =
    tabPortRef?.getWindow(windowId) ??
    ((doc.defaultView as Window | null) ?? undefined);
  if (!win) {
    await ctx.execute("workspace.open", { id: workspace.id, mode: "append" });
    return;
  }
  const result = await openChoiceModal(win, {
    title: l10n.t("grouptab-workspace-open-title"),
    message: l10n.t("grouptab-workspace-open-message", { name: workspace.name }),
    options: [
      {
        id: "replace",
        label: l10n.t("grouptab-workspace-open-replace"),
        primary: true,
      },
      {
        id: "append",
        label: l10n.t("grouptab-workspace-open-append"),
      },
    ],
    cancelLabel: l10n.t("grouptab-action-cancel"),
    rememberLabel: l10n.t("grouptab-workspace-open-remember"),
  });
  if (!result) {
    return;
  }
  if (result.remember) {
    await ctx.execute("workspace.setOpenMode", { mode: result.choice });
  }
  await ctx.execute("workspace.open", { id: workspace.id, mode: result.choice });
}

const slots: SlotContribution[] = [
  {
    id: "workspaces.slot.panel",
    slot: "hub.panels",
    title: "grouptab-workspaces-title",
    icon: "layers",
    priority: 35,
    render(ctx) {
      const svc = requireService();
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const workspaces = svc.list();
      const details = doc.createElement("details");
      details.className = "gt-details gt-workspaces";

      const summary = doc.createElement("summary");
      summary.appendChild(el(doc, "span", "gt-summary-label", l10n.t("grouptab-workspaces-title")));
      summary.appendChild(el(doc, "span", "gt-section-count", String(workspaces.length)));
      details.appendChild(summary);

      const body = el(doc, "div", "gt-details-body");

      const form = el(doc, "div", "gt-ws-form");
      const input = doc.createElement("input");
      input.type = "text";
      input.className = "gt-ws-input";
      input.placeholder = l10n.t("grouptab-workspace-name-placeholder");
      const save = (): void => {
        const name = input.value.trim();
        input.value = "";
        void ctx.execute("workspace.save", name ? { name } : {});
      };
      input.addEventListener("keydown", (event: KeyboardEvent) => {
        if (event.key === "Enter") {
          event.preventDefault();
          save();
        }
      });
      form.appendChild(input);
      form.appendChild(
        button(doc, "gt-btn gt-primary gt-ws-save", l10n.t("grouptab-workspace-save"), save),
      );
      const fileInput = doc.createElement("input");
      fileInput.type = "file";
      fileInput.accept = ".json,application/json";
      fileInput.className = "gt-ws-import-file";
      fileInput.style.display = "none";
      fileInput.addEventListener("change", () => {
        const file = fileInput.files?.[0];
        if (!file) {
          return;
        }
        void readFileText(doc, file)
          .then((text) => ctx.execute("workspace.import", { json: text }))
          .catch((error) => {
            logRef?.warn("workspace.import_read_failed", String(error));
            uiRef?.toast(
              l10n.t("grouptab-workspace-import-failed", { reason: String(error) }),
              "error",
            );
          })
          .finally(() => {
            fileInput.value = "";
          });
      });
      form.appendChild(fileInput);
      form.appendChild(
        button(doc, "gt-btn gt-ws-import", l10n.t("grouptab-workspace-import"), () => {
          fileInput.click();
        }),
      );
      const sharedFileInput = doc.createElement("input");
      sharedFileInput.type = "file";
      sharedFileInput.accept = ".json,application/json";
      sharedFileInput.className = "gt-ws-import-shared-file";
      sharedFileInput.style.display = "none";
      sharedFileInput.addEventListener("change", () => {
        const file = sharedFileInput.files?.[0];
        if (!file) {
          return;
        }
        void readFileText(doc, file)
          .then((text) => ctx.execute("workspace.importShared", { json: text }))
          .catch((error) => {
            logRef?.warn("workspace.shared_import_read_failed", String(error));
            uiRef?.toast(
              l10n.t("grouptab-workspace-shared-import-failed", { reason: String(error) }),
              "error",
            );
          })
          .finally(() => {
            sharedFileInput.value = "";
          });
      });
      form.appendChild(sharedFileInput);
      form.appendChild(
        button(
          doc,
          "gt-btn gt-ws-import-shared",
          l10n.t("grouptab-workspace-import-shared"),
          () => {
            sharedFileInput.click();
          },
        ),
      );
      body.appendChild(form);

      const modeRow = el(doc, "div", "gt-field-row");
      const modeLabel = doc.createElement("label");
      modeLabel.textContent = l10n.t("grouptab-workspace-open-mode");
      const modeSelect = doc.createElement("select");
      modeSelect.className = "gt-select gt-ws-mode";
      for (const mode of OPEN_MODES) {
        const option = doc.createElement("option");
        option.value = mode;
        option.textContent = l10n.t(`grouptab-workspace-mode-${mode}`);
        option.selected = mode === openModeRef;
        modeSelect.appendChild(option);
      }
      modeSelect.addEventListener("change", () => {
        void ctx.execute("workspace.setOpenMode", { mode: modeSelect.value });
      });
      modeRow.appendChild(modeLabel);
      modeRow.appendChild(modeSelect);
      body.appendChild(modeRow);

      const list = el(doc, "div", "gt-ws-list");
      if (!workspaces.length) {
        list.appendChild(el(doc, "div", "gt-empty", l10n.t("grouptab-workspace-empty")));
      }
      for (const workspace of workspaces) {
        list.appendChild(renderWorkspaceRow(doc, l10n, ctx, workspace));
      }
      body.appendChild(list);

      details.appendChild(body);
      return details;
    },
  },
];

/**
 * Workspaces: save the current window's groups as a reusable workspace, reopen
 * it (replace or append, chosen via a dialog and optionally remembered),
 * update, rename, delete, import and export JSON. Opening captures a snapshot
 * through the `snapshots` service when available.
 */
export const workspacesFeature: FeatureModule = {
  id: "workspaces",
  name: "Workspaces",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  settings: [
    {
      key: "openMode",
      type: "enum",
      default: "ask",
      label: "grouptab-workspace-open-mode",
      options: [
        { value: "ask", label: "grouptab-workspace-mode-ask" },
        { value: "replace", label: "grouptab-workspace-mode-replace" },
        { value: "append", label: "grouptab-workspace-mode-append" },
      ],
    },
  ],
  commands,
  slots,
  setup(ctx: FeatureContext) {
    const groups = ctx.services.get<GroupsService>("groups");
    const tabPort = ctx.services.get<TabPort>("tabPort");
    const itemPort = ctx.services.get<import("../../core/ports").ItemPort>("itemPort");
    const appInfo = ctx.services.tryGet<AppInfo>("appInfo");
    const storage = ctx.storage.namespace<WorkspacesData>("workspaces", {
      schemaVersion: 1,
      defaultData: DEFAULT_WORKSPACES_DATA,
    });
    l10nRef = ctx.l10n;
    tabPortRef = tabPort;
    logRef = ctx.logger;
    uiRef = ctx.services.tryGet<UiContext>("ui") ?? ctx.ui;
    const initialMode = ctx.settings.get("openMode");
    openModeRef = initialMode === "replace" || initialMode === "append" ? initialMode : "ask";
    ctx.disposables.add(
      ctx.settings.subscribe("openMode", (value) => {
        openModeRef = value === "replace" || value === "append" ? value : "ask";
      }),
    );
    service = new WorkspaceService({
      storage,
      groups,
      tabPort,
      itemPort,
      snapshots: () => ctx.services.tryGet<SnapshotService>("snapshots"),
      events: ctx.events,
      logger: ctx.logger,
      l10n: ctx.l10n,
      baseDir: appInfo?.baseDir ?? "/data/group-tab",
    });
    const svc = service;
    ctx.services.provide("workspaces", svc);
    ctx.disposables.addFn(() => {
      if (service === svc) {
        service = undefined;
      }
    });
    const palette = ctx.services.tryGet<PaletteService>("palette");
    if (palette) {
      ctx.disposables.add(
        palette.registerProvider({
          id: "workspaces",
          search(query, context) {
            const current = service;
            if (!current) {
              return [];
            }
            const items: PaletteItem[] = [];
            for (const workspace of current.list()) {
              if (!matchesPaletteQuery(workspace.name, query)) {
                continue;
              }
              const tabs = workspace.groups.reduce((sum, group) => sum + group.tabs.length, 0);
              const workspaceId = workspace.id;
              items.push({
                id: `workspace:${workspaceId}`,
                kind: "workspace",
                title: workspace.name,
                subtitle: ctx.l10n.t("grouptab-workspace-counts", {
                  groups: workspace.groups.length,
                  tabs,
                }),
                keywords: workspace.name,
                run: () => {
                  void ctx.ui.execute("workspace.open", {
                    id: workspaceId,
                    windowId: context.windowId,
                  });
                },
              });
            }
            return items;
          },
        }),
      );
    }
    ctx.logger.info("feature.setup", "workspaces ready", {
      workspaces: svc.list().length,
      openMode: openModeRef,
      palette: Boolean(palette),
    });
  },
};
