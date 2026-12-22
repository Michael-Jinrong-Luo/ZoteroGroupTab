import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import type { FeatureManager } from "../../kernel/feature-manager";
import type { Logger } from "../../kernel/logger";
import { redactText } from "../../kernel/logger";
import type { AuditLog } from "../../kernel/audit";
import type { Registry } from "../../kernel/registry";
import type { ServiceContainer } from "../../kernel/services";
import type { StateStore } from "../../kernel/state-store";
import { renderSlot, type RenderedSlot } from "../../ui/slots";

export interface AppInfo {
  id: string;
  version: string;
  zoteroVersion: string;
  platformVersion: string;
  locale: string;
  baseDir: string;
  logDir: string;
  rootURI: string;
}

function buildBundle(services: ServiceContainer): Record<string, unknown> {
  const appInfo = services.get<AppInfo>("appInfo");
  const manager = services.get<FeatureManager>("features");
  const registry = services.get<Registry>("registry");
  const stateStore = services.get<StateStore>("stateStore");
  const logger = services.get<Logger>("logger");
  const audit = services.get<AuditLog>("audit");
  const state = stateStore.peek();
  const groups = Object.keys(state.core.groups).length;
  let bindings = 0;
  let orphans = 0;
  for (const byTab of Object.values(state.core.bindings)) {
    for (const binding of Object.values(byTab)) {
      bindings += 1;
      if (binding.orphaned) {
        orphans += 1;
      }
    }
  }
  return {
    exportedAt: new Date().toISOString(),
    environment: {
      ...appInfo,
      userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
    },
    capabilities: { ...(services.tryGet<Record<string, unknown>>("capabilities") ?? {}) },
    features: manager.states(),
    registry: registry.counts(),
    state: {
      schemaVersion: state.schemaVersion,
      revision: state.revision,
      savedAt: state.savedAt,
      degraded: stateStore.isDegraded(),
      readOnly: stateStore.isReadOnly(),
      loadInfo: stateStore.getLoadInfo(),
      groups,
      bindings,
      orphans,
    },
    services: services.list(),
    logs: logger.recent(200),
    audit: audit.recent(200),
  };
}

function formatTime(ts: string): string {
  try {
    return new Date(ts).toLocaleTimeString();
  } catch {
    return ts;
  }
}

const commands: CommandContribution[] = [
  {
    id: "diagnostics.export",
    title: "grouptab-diag-export",
    async run(_args, ctx) {
      const services = ctx.services;
      const appInfo = services.get<AppInfo>("appInfo");
      const logger = services.get<Logger>("logger");
      const ui = services.tryGet<UiContext>("ui");
      try {
        const bundle = buildBundle(services);
        const dir = PathUtils.join(appInfo.baseDir, "diagnostics");
        await IOUtils.makeDirectory(dir, { createAncestors: true, ignoreExisting: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const path = PathUtils.join(dir, `diagnostics-${stamp}.json`);
        await IOUtils.writeUTF8(path, JSON.stringify(bundle, null, 2));
        ctx.logger.info("diagnostics.exported", "Diagnostics bundle written", {
          file: path.slice(path.lastIndexOf("diagnostics")),
        });
        ui?.toast(ctx.l10n.t("grouptab-diag-exported", { path }), "info");
        return { path };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.logger.error("diagnostics.export_failed", message);
        ui?.toast(ctx.l10n.t("grouptab-diag-failed"), "error");
        throw error;
      }
    },
  },
];

const slots: SlotContribution[] = [
  {
    id: "diagnostics.slot.panel",
    slot: "hub.panels",
    title: "grouptab-diag-title",
    icon: "activity",
    priority: 20,
    render(ctx) {
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const services = ctx.services as ServiceContainer;
      const appInfo = services.tryGet<AppInfo>("appInfo");
      const manager = services.tryGet<FeatureManager>("features");
      const registry = services.tryGet<Registry>("registry");
      const stateStore = services.tryGet<StateStore>("stateStore");
      const logger = services.tryGet<Logger>("logger");
      const audit = services.tryGet<AuditLog>("audit");
      const baseDir = appInfo?.baseDir ?? "";

      const details = doc.createElement("details");
      details.className = "gt-details gt-diagnostics";
      const summary = doc.createElement("summary");
      const summaryLabel = doc.createElement("span");
      summaryLabel.className = "gt-summary-label";
      summaryLabel.textContent = l10n.t("grouptab-diag-title");
      summary.appendChild(summaryLabel);
      details.appendChild(summary);

      const body = doc.createElement("div");
      body.className = "gt-details-body";
      details.appendChild(body);

      const actions = doc.createElement("div");
      actions.className = "gt-field-row";
      const refreshBtn = doc.createElement("button");
      refreshBtn.type = "button";
      refreshBtn.className = "gt-btn";
      refreshBtn.textContent = l10n.t("grouptab-diag-refresh");
      refreshBtn.addEventListener("click", () => ctx.refresh?.());
      actions.appendChild(refreshBtn);
      const exportBtn = doc.createElement("button");
      exportBtn.type = "button";
      exportBtn.className = "gt-btn gt-primary";
      exportBtn.textContent = l10n.t("grouptab-diag-export");
      exportBtn.addEventListener("click", () => {
        void ctx.execute("diagnostics.export", {}).then(() => ctx.refresh?.());
      });
      actions.appendChild(exportBtn);
      body.appendChild(actions);

      const section = (title: string): HTMLElement => {
        const wrap = doc.createElement("div");
        wrap.className = "gt-diag-section";
        const heading = doc.createElement("div");
        heading.className = "gt-section-title";
        heading.textContent = title;
        wrap.appendChild(heading);
        body.appendChild(wrap);
        return wrap;
      };
      const kv = (parent: HTMLElement, key: string, value: string): void => {
        const row = doc.createElement("div");
        row.className = "gt-kv";
        const k = doc.createElement("span");
        k.className = "gt-kv-key";
        k.textContent = key;
        const v = doc.createElement("span");
        v.className = "gt-kv-value";
        v.textContent = value;
        row.appendChild(k);
        row.appendChild(v);
        parent.appendChild(row);
      };

      // Environment
      const env = section(l10n.t("grouptab-diag-environment"));
      if (appInfo) {
        kv(env, "plugin", `${appInfo.id} v${appInfo.version}`);
        kv(env, "zotero", appInfo.zoteroVersion);
        kv(env, "platform", appInfo.platformVersion);
        kv(env, "locale", appInfo.locale);
        kv(env, "data", appInfo.baseDir);
      }

      // Capabilities
      if (manager) {
        const caps = section(l10n.t("grouptab-diag-capabilities"));
        const capabilities =
          (services.tryGet<Record<string, unknown>>("capabilities") as
            | Record<string, unknown>
            | undefined) ??
          (ctx.capabilities as Record<string, unknown> | undefined) ??
          {};
        for (const [key, value] of Object.entries(capabilities)) {
          if (typeof value === "boolean" || typeof value === "string" || typeof value === "number") {
            kv(caps, key, String(value));
          }
        }
      }

      // State
      if (stateStore) {
        const state = stateStore.peek();
        let bindings = 0;
        let orphans = 0;
        for (const byTab of Object.values(state.core.bindings)) {
          for (const binding of Object.values(byTab)) {
            bindings += 1;
            if (binding.orphaned) {
              orphans += 1;
            }
          }
        }
        const st = section(l10n.t("grouptab-diag-state"));
        const line = doc.createElement("div");
        line.className = "gt-diag-summary";
        line.textContent = l10n.t("grouptab-diag-summary", {
          groups: Object.keys(state.core.groups).length,
          bindings,
          orphans,
        });
        st.appendChild(line);
        kv(st, "revision", String(state.revision));
        kv(st, "source", stateStore.getLoadInfo().source);
        kv(st, "degraded", String(stateStore.isDegraded()));
        kv(st, "readOnly", String(stateStore.isReadOnly()));
      }

      // Features
      if (manager) {
        const feat = section(l10n.t("grouptab-diag-features"));
        for (const state of manager.states()) {
          kv(
            feat,
            `${state.id} v${state.version}`,
            `${state.status}${state.error ? ` — ${state.error}` : ""}`,
          );
        }
      }

      // Registry counts
      if (registry) {
        const reg = section(l10n.t("grouptab-diag-registry"));
        for (const [kind, count] of Object.entries(registry.counts())) {
          kv(reg, kind, String(count));
        }
      }

      // Recent logs
      if (logger) {
        const logs = section(l10n.t("grouptab-diag-logs"));
        const recent = logger.recent(8);
        if (!recent.length) {
          const empty = doc.createElement("div");
          empty.className = "gt-empty";
          empty.textContent = l10n.t("grouptab-diag-no-logs");
          logs.appendChild(empty);
        } else {
          for (const record of recent) {
            const row = doc.createElement("div");
            row.className = "gt-diag-log";
            const text = `${formatTime(record.ts)} [${record.level}] ${record.scope} ${record.event}${
              record.msg ? `: ${record.msg}` : ""
            }`;
            row.textContent = redactText(text, baseDir);
            logs.appendChild(row);
          }
        }
      }

      // Recent audit
      if (audit) {
        const ops = section(l10n.t("grouptab-diag-audit"));
        const recent = audit.recent(8);
        for (const entry of recent) {
          const row = doc.createElement("div");
          row.className = `gt-diag-log${entry.ok ? "" : " gt-diag-log-failed"}`;
          row.textContent = `${formatTime(entry.ts)} ${entry.action}${entry.summary ? ` ${entry.summary}` : ""}${
            entry.ok ? "" : " (failed)"
          }`;
          ops.appendChild(row);
        }
      }

      // Extensibility slot: other features can append diagnostics blocks.
      const extraContainer = doc.createElement("div");
      extraContainer.className = "gt-diag-extra";
      body.appendChild(extraContainer);
      const rendered: RenderedSlot[] = [];
      if (registry) {
        try {
          const extra = renderSlot(
            doc,
            "diagnostics.sections",
            { ...ctx, services },
            registry,
            logger?.child("diagnostics"),
          );
          if (extra.container.childNodes.length) {
            extraContainer.appendChild(extra.container);
            rendered.push(extra);
          } else {
            extra.dispose();
          }
        } catch {
          // Extra diagnostics must never break the panel.
        }
      }

      return {
        node: details,
        dispose: () => {
          for (const item of rendered) {
            try {
              item.dispose();
            } catch {
              // Ignore.
            }
          }
        },
      };
    },
  },
];

export const diagnosticsFeature: FeatureModule = {
  id: "diagnostics",
  name: "Diagnostics",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  commands,
  slots,
  setup(ctx: FeatureContext) {
    ctx.logger.info("feature.setup", "diagnostics ready");
  },
};
