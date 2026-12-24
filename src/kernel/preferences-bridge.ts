import type { PrefsPort } from "../core/ports";
import type { SettingDefinition, SettingType } from "./contracts";
import type { FeatureManager, FeatureState } from "./feature-manager";
import { featurePrefKey } from "./feature-settings";
import type { L10n } from "./contracts";
import type { ScopedLogger } from "./logger";
import type { StateStore } from "./state-store";
import { normalizePreviewShortcut } from "../core/preview-shortcut";

export interface PrefFieldModel {
  key: string;
  type: SettingType;
  value: unknown;
  label: string;
  description?: string;
  options?: Array<{ value: string; label: string }>;
}

export interface PrefFeatureModel {
  id: string;
  name: string;
  version: string;
  status: FeatureState["status"];
  protected: boolean;
  enabled: boolean;
  canToggle: boolean;
  meta: string;
  settings: PrefFieldModel[];
}

export interface PrefInfoRow {
  label: string;
  value: string;
}

export interface PrefSectionModel {
  id: string;
  title: string;
  description?: string;
  fields?: PrefFieldModel[];
  features?: PrefFeatureModel[];
  info?: PrefInfoRow[];
  action?: { id: string; label: string };
}

export interface PreferencesModel {
  plugin: {
    id: string;
    version: string;
    zoteroVersion: string;
    locale: string;
    dataDir: string;
    logDir: string;
  };
  sections: PrefSectionModel[];
  texts: {
    loading: string;
    unavailable: string;
    exportOk: string;
    exportFailed: string;
    protectedLabel: string;
    about: string;
    versionLine: string;
  };
}

export interface PreferencesBridgeDeps {
  appInfo: {
    id: string;
    version: string;
    zoteroVersion: string;
    locale: string;
    baseDir: string;
    logDir: string;
  };
  featureManager: FeatureManager;
  stateStore: StateStore;
  prefs: PrefsPort;
  l10n: L10n;
  logger: ScopedLogger;
  execute(commandId: string, args?: Record<string, unknown>): Promise<{
    ok: boolean;
    value?: unknown;
    error?: string;
  }>;
  onChanged?: () => void;
}

function statusKey(status: FeatureState["status"]): string {
  if (status === "active") {
    return "grouptab-feature-active";
  }
  if (status === "failed") {
    return "grouptab-feature-failed";
  }
  return "grouptab-feature-disabled";
}

function coerceValue(def: { type: SettingType; default: unknown }, raw: unknown): unknown {
  if (raw === undefined || raw === null) {
    return def.default;
  }
  if (def.type === "boolean") {
    return Boolean(raw);
  }
  if (def.type === "number") {
    const value = Number(raw);
    return Number.isFinite(value) ? value : def.default;
  }
  return String(raw);
}

/**
 * Bridge between the Zotero Settings pane script (which runs in a separate
 * sandbox without access to the plugin kernel) and Group Tab state. The pane
 * receives a fully localized, declarative model and sends back small actions;
 * every change goes through the same state store / feature manager as the
 * rest of the plugin, so logs and refresh behaviour stay consistent.
 */
export class PreferencesBridge {
  private readonly deps: PreferencesBridgeDeps;

  constructor(deps: PreferencesBridgeDeps) {
    this.deps = deps;
  }

  getModel(): PreferencesModel {
    const { appInfo, featureManager, stateStore, l10n } = this.deps;
    const ui = stateStore.peek().core.ui;
    const general: PrefSectionModel = {
      id: "general",
      title: l10n.t("grouptab-settings-general"),
      description: l10n.t("grouptab-settings-general-desc"),
      fields: [
        {
          key: "panelDock",
          type: "enum",
          value: ui.panelDock,
          label: l10n.t("grouptab-settings-panel-dock"),
          options: (["left", "right", "bottom"] as const).map((dock) => ({
            value: dock,
            label: l10n.t(`grouptab-dock-${dock}`),
          })),
        },
        {
          key: "panelOpen",
          type: "boolean",
          value: ui.panelOpen,
          label: l10n.t("grouptab-settings-panel-open"),
        },
        {
          key: "previewEnabled",
          type: "boolean",
          value: ui.previewEnabled,
          label: l10n.t("grouptab-settings-preview"),
          description: l10n.t("grouptab-settings-preview-desc"),
        },
        {
          key: "previewLargeKey",
          type: "string",
          value: ui.previewLargeKey,
          label: l10n.t("grouptab-settings-preview-large-key"),
          description: l10n.t("grouptab-settings-preview-large-key-desc"),
        },
      ],
    };

    const modules = this.buildFeatures();
    const modulesSection: PrefSectionModel = {
      id: "modules",
      title: l10n.t("grouptab-settings-modules"),
      description: l10n.t("grouptab-settings-modules-desc"),
      features: modules,
    };

    const diagnostics: PrefSectionModel = {
      id: "diagnostics",
      title: l10n.t("grouptab-settings-diagnostics"),
      description: l10n.t("grouptab-settings-diagnostics-desc"),
      info: [
        { label: l10n.t("grouptab-settings-data-dir"), value: appInfo.baseDir },
        { label: l10n.t("grouptab-settings-log-dir"), value: appInfo.logDir },
      ],
      action: { id: "diagnostics.export", label: l10n.t("grouptab-diag-export") },
    };

    const about: PrefSectionModel = {
      id: "about",
      title: l10n.t("grouptab-settings-about"),
      info: [
        {
          label: l10n.t("grouptab-settings-about"),
          value: l10n.t("grouptab-settings-version", {
            version: appInfo.version,
            zotero: appInfo.zoteroVersion,
          }),
        },
      ],
    };

    return {
      plugin: {
        id: appInfo.id,
        version: appInfo.version,
        zoteroVersion: appInfo.zoteroVersion,
        locale: appInfo.locale,
        dataDir: appInfo.baseDir,
        logDir: appInfo.logDir,
      },
      sections: [general, modulesSection, diagnostics, about],
      texts: {
        loading: l10n.t("grouptab-settings-loading"),
        unavailable: l10n.t("grouptab-settings-unavailable"),
        exportOk: l10n.t("grouptab-settings-export-ok"),
        exportFailed: l10n.t("grouptab-settings-export-failed"),
        protectedLabel: l10n.t("grouptab-settings-module-protected"),
        about: l10n.t("grouptab-settings-about"),
        versionLine: l10n.t("grouptab-settings-version", {
          version: appInfo.version,
          zotero: appInfo.zoteroVersion,
        }),
      },
    };
  }

  private buildFeatures(): PrefFeatureModel[] {
    const { featureManager, prefs, l10n } = this.deps;
    const states = featureManager.states();
    const modules = new Map(featureManager.modulesList.map((module) => [module.id, module]));
    const models: PrefFeatureModel[] = [];
    for (const state of states) {
      const module = modules.get(state.id);
      if (!module) {
        continue;
      }
      const enabledRaw = prefs.get(featurePrefKey(state.id, "enabled"));
      const enabled = enabledRaw === undefined || enabledRaw === null
        ? state.status !== "disabled" && Boolean(module.enabledByDefault ?? true)
        : Boolean(enabledRaw);
      const ctx = featureManager.getContext(state.id);
      const settings: PrefFieldModel[] = [];
      for (const def of module.settings ?? []) {
        // `enabled` is the implicit module toggle; showing it again would duplicate the switch.
        if (def.key === "enabled") {
          continue;
        }
        const raw = ctx
          ? ctx.settings.get(def.key)
          : coerceValue(def, prefs.get(featurePrefKey(state.id, def.key)));
        const field: PrefFieldModel = {
          key: def.key,
          type: def.type,
          value: coerceValue(def, raw),
          label: l10n.t(def.label),
        };
        if (def.description) {
          field.description = l10n.t(def.description);
        }
        if (def.options?.length) {
          field.options = def.options.map((option) => ({
            value: option.value,
            label: l10n.t(option.label),
          }));
        }
        settings.push(field);
      }
      const statusLabel = l10n.t(statusKey(state.status));
      models.push({
        id: state.id,
        name: state.name,
        version: state.version,
        status: state.status,
        protected: state.protected,
        enabled: state.protected ? true : enabled,
        canToggle: !state.protected,
        meta: l10n.t("grouptab-settings-module-meta", {
          version: state.version,
          status: statusLabel,
        }),
        settings,
      });
    }
    return models;
  }

  setGeneral(key: string, value: unknown): boolean {
    const { stateStore, logger } = this.deps;
    let changed = false;
    if (key === "panelDock") {
      if (value !== "left" && value !== "right" && value !== "bottom") {
        return false;
      }
      stateStore.mutate((draft) => {
        draft.core.ui.panelDock = value;
      });
      changed = true;
    } else if (key === "panelOpen") {
      stateStore.mutate((draft) => {
        draft.core.ui.panelOpen = Boolean(value);
      });
      changed = true;
    } else if (key === "previewEnabled") {
      stateStore.mutate((draft) => {
        draft.core.ui.previewEnabled = Boolean(value);
      });
      changed = true;
    } else if (key === "previewLargeKey") {
      if (typeof value !== "string" || !value.trim()) {
        return false;
      }
      const normalized = normalizePreviewShortcut(value);
      stateStore.mutate((draft) => {
        draft.core.ui.previewLargeKey = normalized;
      });
      changed = true;
    }
    if (changed) {
      logger.info("prefs.general_changed", "General setting changed", { key, value });
      this.deps.onChanged?.();
    }
    return changed;
  }

  async setFeatureEnabled(id: string, enabled: boolean): Promise<boolean> {
    const ok = await this.deps.featureManager.setEnabled(id, Boolean(enabled));
    if (ok) {
      this.deps.logger.info("prefs.feature_toggled", "Feature toggled from Settings", {
        featureId: id,
        enabled: Boolean(enabled),
      });
      this.deps.onChanged?.();
    }
    return ok;
  }

  setFeatureSetting(featureId: string, key: string, value: unknown): boolean {
    const { featureManager, prefs, logger } = this.deps;
    const module = featureManager.modulesList.find((item) => item.id === featureId);
    const def: SettingDefinition | undefined = module?.settings?.find((item) => item.key === key);
    if (!module || !def) {
      return false;
    }
    const coerced = coerceValue(def, value);
    const ctx = featureManager.getContext(featureId);
    if (ctx) {
      ctx.settings.set(key, coerced);
    } else {
      prefs.set(featurePrefKey(featureId, key), coerced);
    }
    logger.info("prefs.feature_setting_changed", "Feature setting changed from Settings", {
      featureId,
      key,
      value: coerced,
    });
    this.deps.onChanged?.();
    return true;
  }

  async runAction(
    actionId: string,
    args?: Record<string, unknown>,
  ): Promise<{ ok: boolean; value?: unknown; error?: string }> {
    const result = await this.deps.execute(actionId, args ?? {});
    if (result.ok) {
      this.deps.logger.info("prefs.action_run", "Settings action executed", { actionId });
    } else {
      this.deps.logger.warn("prefs.action_failed", "Settings action failed", {
        actionId,
        error: result.error ?? null,
      });
    }
    return result;
  }
}
