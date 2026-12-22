import type { PrefsPort } from "../core/ports";
import type {
  Capabilities,
  CommandResult,
  FeatureContext,
  FeatureModule,
  FeatureServices,
  FeatureSettings,
  L10n,
  UiContext,
} from "./contracts";
import { DisposableStore } from "./disposables";
import type { EventBus } from "./event-bus";
import { FeatureSettingsImpl, featurePrefKey } from "./feature-settings";
import type { Logger, ScopedLogger } from "./logger";
import type { Registry } from "./registry";
import type { ServiceContainer } from "./services";
import type { StateStore } from "./state-store";

export type FeatureStatus = "pending" | "active" | "failed" | "disabled";

export interface FeatureState {
  id: string;
  name: string;
  version: string;
  status: FeatureStatus;
  protected: boolean;
  enabledByDefault: boolean;
  requires: string[];
  error?: string;
}

export interface FeatureManagerOptions {
  modules: FeatureModule[];
  registry: Registry;
  services: ServiceContainer;
  events: EventBus;
  stateStore: StateStore;
  prefs: PrefsPort;
  l10n: L10n;
  capabilities: Capabilities;
  logger: Logger;
  executeCommand: (commandId: string, args?: unknown) => Promise<CommandResult>;
  toast: (message: string, level?: "info" | "warn" | "error") => void;
  refresh: () => void;
  setupTimeoutMs?: number;
}

interface LoadedFeature {
  module: FeatureModule;
  status: FeatureStatus;
  error?: string;
  disposables?: DisposableStore;
  settings?: FeatureSettingsImpl;
  ctx?: FeatureContext;
}

/**
 * Loads, isolates, disables and re-enables Feature modules at runtime.
 * A failing feature is rolled back (contributions, services, listeners) and
 * never prevents the rest of the plugin from working.
 */
export class FeatureManager {
  private readonly modules: FeatureModule[];
  private readonly byId = new Map<string, FeatureModule>();
  private readonly loaded = new Map<string, LoadedFeature>();
  private readonly order: string[] = [];
  private readonly options: FeatureManagerOptions;
  private readonly setupTimeoutMs: number;

  constructor(options: FeatureManagerOptions) {
    this.options = options;
    this.setupTimeoutMs = options.setupTimeoutMs ?? 5000;
    this.modules = options.modules;
    for (const module of options.modules) {
      if (this.byId.has(module.id)) {
        throw new Error(`Duplicate feature id: ${module.id}`);
      }
      this.byId.set(module.id, module);
      this.loaded.set(module.id, {
        module,
        status: "pending",
      });
    }
  }

  get modulesList(): FeatureModule[] {
    return [...this.modules];
  }

  states(): FeatureState[] {
    return this.modules.map((module) => {
      const entry = this.loaded.get(module.id)!;
      return {
        id: module.id,
        name: module.name,
        version: module.version,
        status: entry.status,
        protected: Boolean(module.protected),
        enabledByDefault: module.enabledByDefault ?? true,
        requires: module.requires ?? [],
        ...(entry.error ? { error: entry.error } : {}),
      };
    });
  }

  isActive(id: string): boolean {
    return this.loaded.get(id)?.status === "active";
  }

  getContext(id: string): FeatureContext | undefined {
    return this.loaded.get(id)?.ctx;
  }

  async loadEnabled(): Promise<void> {
    const pending = new Set(this.modules.map((module) => module.id));
    const progressed = new Set<string>();
    let guard = this.modules.length * this.modules.length + 1;
    while (pending.size && guard > 0) {
      guard -= 1;
      let loadedAny = false;
      for (const id of [...pending]) {
        const module = this.byId.get(id)!;
        const requires = module.requires ?? [];
        const blocking = requires.filter((dep) => !progressed.has(dep));
        if (blocking.length) {
          continue;
        }
        pending.delete(id);
        progressed.add(id);
        loadedAny = true;
        if (!this.isEnabledAtBoot(module)) {
          this.loaded.set(id, { module, status: "disabled" });
          this.options.logger.info("feature.disabled", "Feature disabled by preference", {
            featureId: id,
          });
          continue;
        }
        const missing = requires.filter((dep) => !this.isActive(dep));
        if (missing.length) {
          this.loaded.set(id, {
            module,
            status: "failed",
            error: `Missing dependencies: ${missing.join(", ")}`,
          });
          this.options.logger.warn("feature.missing_dependencies", "Feature skipped", {
            featureId: id,
            missing,
          });
          continue;
        }
        await this.loadModule(module);
      }
      if (!loadedAny) {
        break;
      }
    }
    for (const id of pending) {
      const module = this.byId.get(id)!;
      this.loaded.set(id, {
        module,
        status: "failed",
        error: "Circular dependency or unresolved requirement",
      });
      this.options.logger.error("feature.dependency_cycle", "Feature not loaded", {
        featureId: id,
      });
    }
  }

  async enable(id: string, options: { persist?: boolean } = {}): Promise<boolean> {
    const module = this.byId.get(id);
    if (!module) {
      return false;
    }
    const entry = this.loaded.get(id)!;
    if (entry.status === "active") {
      return true;
    }
    const missing = (module.requires ?? []).filter((dep) => !this.isActive(dep));
    if (missing.length) {
      entry.status = "failed";
      entry.error = `Missing dependencies: ${missing.join(", ")}`;
      this.options.logger.warn("feature.enable_missing_deps", "Cannot enable feature", {
        featureId: id,
        missing,
      });
      this.emitChanged();
      return false;
    }
    if (options.persist !== false) {
      this.options.prefs.set(featurePrefKey(id, "enabled"), true);
    }
    const ok = await this.loadModule(module);
    if (ok) {
      this.options.logger.info("feature.enabled", "Feature enabled", { featureId: id });
    }
    this.emitChanged();
    return ok;
  }

  async disable(id: string, options: { persist?: boolean; cascade?: boolean } = {}): Promise<boolean> {
    const module = this.byId.get(id);
    if (!module) {
      return false;
    }
    if (module.protected) {
      this.options.logger.warn("feature.protected", "Protected feature cannot be disabled", {
        featureId: id,
      });
      return false;
    }
    const entry = this.loaded.get(id)!;
    if (entry.status !== "active" && entry.status !== "failed") {
      if (options.persist !== false) {
        this.options.prefs.set(featurePrefKey(id, "enabled"), false);
      }
      return true;
    }
    if (options.cascade !== false) {
      const dependents = this.modules
        .filter((candidate) => (candidate.requires ?? []).includes(id))
        .map((candidate) => candidate.id)
        .filter((depId) => this.loaded.get(depId)?.status === "active");
      for (const depId of dependents.reverse()) {
        await this.disable(depId, { persist: options.persist, cascade: true });
      }
    }
    this.teardown(id, { persist: options.persist });
    entry.status = "disabled";
    entry.error = undefined;
    this.options.logger.info("feature.disabled_runtime", "Feature disabled", { featureId: id });
    this.emitChanged();
    return true;
  }

  async setEnabled(id: string, enabled: boolean): Promise<boolean> {
    return enabled ? this.enable(id) : this.disable(id);
  }

  async shutdown(): Promise<void> {
    for (const id of [...this.order].reverse()) {
      const entry = this.loaded.get(id);
      if (entry && (entry.status === "active" || entry.status === "failed")) {
        this.teardown(id, { persist: false });
        entry.status = "disabled";
      }
    }
    this.order.length = 0;
  }

  // ---------------------------------------------------------------- internal

  private isEnabledAtBoot(module: FeatureModule): boolean {
    const raw = this.options.prefs.get(featurePrefKey(module.id, "enabled"));
    if (raw === undefined || raw === null) {
      return module.enabledByDefault ?? true;
    }
    return Boolean(raw);
  }

  private async loadModule(module: FeatureModule): Promise<boolean> {
    const entry = this.loaded.get(module.id)!;
    const disposables = new DisposableStore();
    const settings = new FeatureSettingsImpl(
      module.id,
      module.settings,
      this.options.prefs,
      module.enabledByDefault ?? true,
    );
    disposables.addFn(() => settings.dispose());
    const scopedLogger = this.options.logger.child(module.id);

    const events: FeatureContext["events"] = {
      on: (event, handler) => disposables.add(this.options.events.on(event, handler)),
      once: (event, handler) => disposables.add(this.options.events.once(event, handler)),
      before: (event, handler, opts) =>
        disposables.add(this.options.events.before(event, handler, opts)),
      emit: (event, payload) => this.options.events.emit(event, payload),
    };

    const services: FeatureServices = {
      provide: <T>(id: string, value: T) =>
        disposables.add(this.options.services.provide(module.id, id, value)),
      get: <T>(id: string) => this.options.services.get<T>(id),
      tryGet: <T>(id: string) => this.options.services.tryGet<T>(id),
      has: (id: string) => this.options.services.has(id),
    };

    const ui: UiContext = {
      toast: (message, level) => this.options.toast(message, level),
      execute: <T = unknown>(commandId: string, args?: unknown) =>
        this.options.executeCommand(commandId, args) as Promise<CommandResult<T>>,
      refresh: () => this.options.refresh(),
    };

    const ctx: FeatureContext = {
      featureId: module.id,
      logger: scopedLogger,
      events,
      services,
      storage: this.options.stateStore,
      settings,
      l10n: this.options.l10n,
      ui,
      capabilities: this.options.capabilities,
      disposables,
    };

    entry.status = "pending";
    entry.error = undefined;
    entry.disposables = disposables;
    entry.settings = settings;
    entry.ctx = ctx;

    try {
      for (const cmd of module.commands ?? []) {
        this.options.registry.register("commands", module.id, cmd);
      }
      for (const menu of module.menus ?? []) {
        this.options.registry.register("menus", module.id, menu);
      }
      for (const slot of module.slots ?? []) {
        this.options.registry.register("slots", module.id, slot);
      }
      for (const section of (module as any).settingsSections ?? []) {
        this.options.registry.register("settingsSections", module.id, section);
      }
      for (const hook of module.events ?? []) {
        if (hook.type === "before") {
          disposables.add(
            this.options.events.before(hook.event, hook.handler as any, {
              priority: hook.priority,
            }),
          );
        } else {
          disposables.add(this.options.events.on(hook.event, hook.handler as any));
        }
      }
      const startedAt = Date.now();
      await this.withTimeout(Promise.resolve().then(() => module.setup(ctx)), module.id);
      const ms = Date.now() - startedAt;
      entry.status = "active";
      entry.error = undefined;
      this.order.push(module.id);
      scopedLogger.info("feature.ready", "Feature initialized", { ms });
      return true;
    } catch (error) {
      entry.status = "failed";
      entry.error = error instanceof Error ? error.message : String(error);
      scopedLogger.error("feature.setup_failed", "Feature failed to initialize", {
        error: entry.error,
      });
      this.rollback(module.id);
      return false;
    }
  }

  private teardown(id: string, options: { persist?: boolean }): void {
    const entry = this.loaded.get(id);
    if (!entry) {
      return;
    }
    this.rollback(id);
    const index = this.order.indexOf(id);
    if (index !== -1) {
      this.order.splice(index, 1);
    }
    if (options.persist !== false) {
      this.options.prefs.set(featurePrefKey(id, "enabled"), false);
    }
  }

  private rollback(id: string): void {
    const entry = this.loaded.get(id);
    if (!entry) {
      return;
    }
    try {
      entry.disposables?.dispose();
    } catch {
      // Ignore.
    }
    try {
      this.options.registry.unregisterOwner(id);
    } catch {
      // Ignore.
    }
    try {
      this.options.services.removeByOwner(id);
    } catch {
      // Ignore.
    }
    entry.disposables = undefined;
    entry.settings = undefined;
    entry.ctx = undefined;
  }

  private withTimeout<T>(promise: Promise<T>, featureId: string): Promise<T> {
    if (!this.setupTimeoutMs || this.setupTimeoutMs <= 0) {
      return promise;
    }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Feature '${featureId}' setup timed out after ${this.setupTimeoutMs}ms`));
      }, this.setupTimeoutMs);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  private emitChanged(): void {
    void this.options.events.emit("features:changed", {
      active: this.states()
        .filter((state) => state.status === "active")
        .map((state) => state.id),
    });
    try {
      this.options.refresh();
    } catch {
      // Ignore.
    }
  }
}

export type { ScopedLogger };
