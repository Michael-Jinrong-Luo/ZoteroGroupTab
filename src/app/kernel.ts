import { PaletteRegistry } from "../core/palette";
import { SelectionStore } from "../core/selection";
import { FEATURE_MODULES } from "../features/index";
import type { AppInfo } from "../features/diagnostics";
import type { CollapseService } from "../features/group-collapse/service";
import type { GroupsService } from "../features/groups-core/types";
import { JsonFileStore } from "../infrastructure/fs/json-file-store";
import { ZoteroNativeMenuAdapter } from "../infrastructure/zotero/zotero-menu-adapter";
import { ZoteroPrefsPort } from "../infrastructure/zotero/prefs-port";
import { ZoteroItemAdapter } from "../infrastructure/zotero/zotero-item-adapter";
import { ZoteroLibraryAdapter } from "../infrastructure/zotero/zotero-library-adapter";
import { ZoteroPreferencePaneAdapter } from "../infrastructure/zotero/zotero-preference-pane";
import { ZoteroTabAdapter } from "../infrastructure/zotero/zotero-tab-adapter";
import { AuditLog } from "../kernel/audit";
import { CommandBus } from "../kernel/command-bus";
import type { CommandResult, UiContext } from "../kernel/contracts";
import { EventBus } from "../kernel/event-bus";
import { FeatureManager } from "../kernel/feature-manager";
import { PreferencesBridge } from "../kernel/preferences-bridge";
import { L10nService } from "../kernel/l10n";
import { isLogLevel, Logger, type LogLevel, type ScopedLogger } from "../kernel/logger";
import { Registry } from "../kernel/registry";
import { ServiceContainer } from "../kernel/services";
import { StateStore } from "../kernel/state-store";
import { WindowUiHost } from "../ui/host";
import { runM1Smoke } from "./smoke";
import { GroupTabPublicApiImpl, type GroupTabPublicApi } from "../api/public-api";

export interface StartupOptions {
  id: string;
  version: string;
  rootURI: string;
  reason?: number;
}

/**
 * Application kernel: wires ports, kernel services, feature modules and the
 * per-window UI hosts. This is the only place that knows all features; adding
 * a feature means adding it to FEATURE_MODULES, nothing else here changes.
 */
export class GroupTabApp {
  private options: StartupOptions | undefined;
  private logger: Logger | undefined;
  private log: ScopedLogger | undefined;
  private audit: AuditLog | undefined;
  private events: EventBus | undefined;
  private registry: Registry | undefined;
  private services: ServiceContainer | undefined;
  private prefs: ZoteroPrefsPort | undefined;
  private stateStore: StateStore | undefined;
  private tabPort: ZoteroTabAdapter | undefined;
  private nativeMenu: ZoteroNativeMenuAdapter | undefined;
  private itemPort: ZoteroItemAdapter | undefined;
  private libraryPort: ZoteroLibraryAdapter | undefined;
  private palette: PaletteRegistry | undefined;
  private selection: SelectionStore | undefined;
  private preferencePane: ZoteroPreferencePaneAdapter | undefined;
  private preferencesBridge: PreferencesBridge | undefined;
  private l10n: L10nService | undefined;
  private commandBus: CommandBus | undefined;
  private publicApi: GroupTabPublicApi | undefined;
  private featureManager: FeatureManager | undefined;
  private appInfo: AppInfo | undefined;
  private iconUrl = "";
  private readonly hosts = new Map<Window, WindowUiHost>();
  private readonly pendingWindows = new Set<Window>();
  private ready = false;
  private stopped = false;
  private readonly onWindowUnload = (event: Event): void => {
    const win = event.currentTarget as Window | null;
    if (win && !this.stopped) {
      this.handleWindowClosed(win);
    }
  };

  async startup(options: StartupOptions): Promise<void> {
    this.options = options;
    this.stopped = false;
    try {
      const baseDir = this.resolveBaseDir();
      const logDir = PathUtils.join(baseDir, "logs");
      const zoteroVersion = String(Zotero.version ?? "unknown");
      const platformVersion = String(Services.appinfo?.platformVersion ?? "unknown");
      const prefLevel = Zotero.Prefs.get("extensions.grouptab.logLevel", true);
      const level: LogLevel = isLogLevel(prefLevel) ? prefLevel : "info";

      this.logger = new Logger({
        baseDir,
        logDir,
        level,
        pluginVersion: options.version,
        zoteroVersion,
      });
      this.log = this.logger.child("app");
      this.log.info("app.start", "Group Tab starting", {
        pluginID: options.id,
        pluginVersion: options.version,
        zoteroVersion,
        platformVersion,
        dataDir: baseDir,
        reason: options.reason ?? null,
      });

      this.audit = new AuditLog({ logDir, baseDir });
      this.events = new EventBus({
        onError: (event, error, kind) => {
          this.log?.error("event.handler_failed", String(error), { event, kind });
        },
      });
      this.registry = new Registry({
        onError: (message, error) => {
          this.log?.error("registry.error", message, { error: String(error ?? "") });
        },
      });
      this.services = new ServiceContainer();
      this.prefs = new ZoteroPrefsPort();
      const persistence = new JsonFileStore(baseDir);
      this.stateStore = new StateStore({
        persistence,
        logger: this.logger.child("state"),
        events: this.events,
      });
      this.l10n = new L10nService();
      this.tabPort = new ZoteroTabAdapter();
      this.nativeMenu = new ZoteroNativeMenuAdapter();
      this.itemPort = new ZoteroItemAdapter();
      this.libraryPort = new ZoteroLibraryAdapter();
      this.selection = new SelectionStore();
      this.preferencePane = new ZoteroPreferencePaneAdapter();
      this.iconUrl = `${options.rootURI}content/icons/icon.png`;
      this.appInfo = {
        id: options.id,
        version: options.version,
        zoteroVersion,
        platformVersion,
        locale: this.l10n.locale,
        baseDir,
        logDir,
        rootURI: options.rootURI,
      };

      const capabilities = this.tabPort.capabilities;
      this.services.provide("kernel", "appInfo", this.appInfo);
      this.services.provide("kernel", "logger", this.logger);
      this.services.provide("kernel", "audit", this.audit);
      this.services.provide("kernel", "eventBus", this.events);
      this.services.provide("kernel", "registry", this.registry);
      this.services.provide("kernel", "services", this.services);
      this.services.provide("kernel", "prefs", this.prefs);
      this.services.provide("kernel", "tabPort", this.tabPort);
      this.services.provide("kernel", "nativeMenu", this.nativeMenu);
      this.services.provide("kernel", "itemPort", this.itemPort);
      this.services.provide("kernel", "libraryPort", this.libraryPort);
      this.services.provide("kernel", "selection", this.selection);
      this.services.provide("kernel", "preferencePane", this.preferencePane);
      this.services.provide("kernel", "l10n", this.l10n);
      this.services.provide("kernel", "stateStore", this.stateStore);
      this.services.provide(
        "kernel",
        "capabilities",
        capabilities as unknown as Record<string, unknown>,
      );

      this.palette = new PaletteRegistry({
        onError: (message, error) => {
          this.log?.warn("palette.provider_failed", message, { error: String(error) });
        },
      });
      this.services.provide("kernel", "palette", this.palette);

      this.commandBus = new CommandBus({
        registry: this.registry,
        events: this.events,
        services: this.services,
        l10n: this.l10n,
        logger: this.logger,
        audit: this.audit,
        capabilities,
      });
      this.services.provide("kernel", "commandBus", this.commandBus);
      this.publicApi = new GroupTabPublicApiImpl({
        registry: this.registry,
        events: this.events,
        services: this.services,
        commandBus: this.commandBus,
      });
      this.services.provide("kernel", "publicApi", this.publicApi);

      const uiService: UiContext = {
        toast: (message, toastLevel) => this.toastAll(message, toastLevel),
        execute: <T = unknown>(commandId: string, args?: unknown) =>
          this.commandBus!.execute<T>(commandId, args as any),
        refresh: () => this.refreshAll(),
        openHub: (tabId?: string) => this.openHubAll(tabId),
        openSettings: () => this.openSettingsAll(),
      };
      this.services.provide("kernel", "ui", uiService);

      this.featureManager = new FeatureManager({
        modules: FEATURE_MODULES,
        registry: this.registry,
        services: this.services,
        events: this.events,
        stateStore: this.stateStore,
        prefs: this.prefs,
        l10n: this.l10n,
        capabilities,
        logger: this.logger,
        executeCommand: (commandId, args) => this.commandBus!.execute(commandId, args as any),
        toast: (message, toastLevel) => this.toastAll(message, toastLevel),
        refresh: () => this.refreshAll(),
      });
      this.services.provide("kernel", "features", this.featureManager);

      this.preferencesBridge = new PreferencesBridge({
        appInfo: this.appInfo,
        featureManager: this.featureManager,
        stateStore: this.stateStore,
        prefs: this.prefs,
        l10n: this.l10n,
        logger: this.logger.child("preferences"),
        execute: (commandId, args) => this.commandBus!.execute(commandId, args as any),
        onChanged: () => this.refreshAll(),
      });
      this.services.provide("kernel", "preferences", this.preferencesBridge);

      try {
        await Zotero.initializationPromise;
      } catch (error) {
        this.log.warn("app.init_wait_failed", String(error));
      }
      if (this.stopped) {
        return;
      }
      try {
        await Zotero.uiReadyPromise;
      } catch {
        // uiReadyPromise is best-effort; window hooks still fire.
      }
      if (this.stopped) {
        return;
      }

      const loadInfo = await this.stateStore.load();
      if (this.stopped) {
        return;
      }

      await this.featureManager.loadEnabled();
      if (this.stopped) {
        return;
      }
      this.ready = true;

      // Mount every main window that already exists before reconciliation.
      const windows: Window[] = Zotero.getMainWindows?.() ?? [];
      for (const win of windows) {
        this.mountWindow(win);
      }
      for (const win of [...this.pendingWindows]) {
        this.pendingWindows.delete(win);
        this.mountWindow(win);
      }

      const active = this.featureManager
        .states()
        .filter((state) => state.status === "active")
        .map((state) => state.id);
      const failed = this.featureManager
        .states()
        .filter((state) => state.status === "failed")
        .map((state) => state.id);
      this.log.info("app.ready", "Group Tab ready", {
        active,
        failed,
        stateSource: loadInfo.source,
        recoveredFromBackup: loadInfo.recoveredFromBackup,
      });
      if (loadInfo.recoveredFromBackup) {
        this.toastAll(this.l10n.t("grouptab-status-degraded"), "warn");
      }

      await this.events.emit("app:ready", {});
      for (const [, host] of this.hosts) {
        host.forceRefresh();
      }
      try {
        if (Zotero.Prefs.get("extensions.grouptab.m1.selfTest", true) === true) {
          const timer = setTimeout(() => {
            void this.maybeRunSmokeTest();
          }, 1200);
          void timer;
        }
      } catch {
        // Hidden test pref is best-effort.
      }
    } catch (error) {
      try {
        this.log?.error("app.startup_failed", String(error));
        Zotero.debug(`Group Tab startup error: ${String(error)}`);
        Components.utils.reportError(error);
      } catch {
        // Ignore reporting failures.
      }
    }
  }

  onMainWindowLoad(win: Window): void {
    if (this.stopped) {
      return;
    }
    if (!this.ready) {
      this.pendingWindows.add(win);
      return;
    }
    this.mountWindow(win);
  }

  onMainWindowUnload(win: Window): void {
    if (this.stopped) {
      return;
    }
    this.handleWindowClosed(win);
  }

  shutdown(reason?: number): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.ready = false;
    try {
      this.log?.info("app.shutdown", "Group Tab shutting down", { reason: reason ?? null });
    } catch {
      // Ignore.
    }
    try {
      for (const [win, host] of [...this.hosts]) {
        try {
          win.removeEventListener("unload", this.onWindowUnload);
        } catch {
          // Ignore.
        }
        try {
          host.dispose();
        } catch {
          // Ignore.
        }
        try {
          this.tabPort?.unregisterWindow(win);
        } catch {
          // Ignore.
        }
      }
      this.hosts.clear();
    } catch {
      // Ignore.
    }
    const finish = async (): Promise<void> => {
      try {
        // Awaited lifecycle event so features can persist shutdown work
        // (e.g. a final snapshot and a clean-session marker) before teardown.
        await this.events?.emitAsync("app:shutdown", { reason: reason ?? null });
      } catch {
        // Ignore.
      }
      try {
        this.selection?.clearAll();
      } catch {
        // Ignore.
      }
      try {
        await this.featureManager?.shutdown();
      } catch {
        // Ignore.
      }
      try {
        this.nativeMenu?.destroy();
      } catch {
        // Ignore.
      }
      try {
        this.tabPort?.destroy();
      } catch {
        // Ignore.
      }
      try {
        await this.stateStore?.flush();
      } catch {
        // Ignore.
      }
      try {
        await this.audit?.flush();
      } catch {
        // Ignore.
      }
      try {
        this.log?.info("app.stopped", "Group Tab stopped", { reason: reason ?? null });
      } catch {
        // Ignore.
      }
      try {
        await this.logger?.flush();
      } catch {
        // Ignore.
      }
      try {
        this.services?.clear();
      } catch {
        // Ignore.
      }
    };
    void finish().catch(() => undefined);
  }

  // ---------------------------------------------------------------- internal

  private async maybeRunSmokeTest(): Promise<void> {
    if (this.stopped || !this.appInfo || !this.logger || !this.log) {
      return;
    }
    const entry = this.hosts.entries().next().value as [Window, WindowUiHost] | undefined;
    if (!entry) {
      this.log.warn("smoke.no_window", "Self-test skipped: no main window mounted");
      return;
    }
    const [win] = entry;
    const windowId = this.tabPort?.getWindowId(win);
    const services = this.services;
    if (!windowId || !services) {
      return;
    }
    await runM1Smoke({
      baseDir: this.appInfo.baseDir,
      win,
      windowId,
      services,
      logger: this.logger.child("smoke"),
      execute: (commandId, args) => this.executeForWindow(windowId, commandId, args),
      quit: () => {
        try {
          Services.startup.quit(Components.interfaces.nsIAppStartup.eAttemptQuit);
        } catch (error) {
          this.log?.error("smoke.quit_failed", String(error));
        }
      },
    });
  }

  private mountWindow(win: Window): void {
    if (this.stopped || this.hosts.has(win)) {
      return;
    }
    const tabPort = this.tabPort;
    const services = this.services;
    const stateStore = this.stateStore;
    const logger = this.logger;
    const l10n = this.l10n;
    const commandBus = this.commandBus;
    const registry = this.registry;
    if (!tabPort || !services || !stateStore || !logger || !l10n || !commandBus || !registry) {
      return;
    }
    try {
      const windowId = tabPort.getWindowId(win);
      void l10n.loadForDocument(win, (message, error) => {
        this.log?.warn("l10n.load_failed", message, { error: String(error ?? "") });
      });
      const host = new WindowUiHost({
        win,
        windowId,
        l10n,
        registry,
        logger: logger.child("ui"),
        services,
        stateStore,
        groups: services.get<GroupsService>("groups"),
        iconUrl: this.iconUrl,
        ...(this.selection ? { selection: this.selection } : {}),
        execute: (commandId, args) => this.executeForWindow(windowId, commandId, args),
        buildCommandContext: () => commandBus.buildContext(windowId),
        getCollapse: () => services.tryGet<CollapseService>("collapse"),
      });
      this.hosts.set(win, host);
      win.addEventListener("unload", this.onWindowUnload);
      this.log?.info("window.mounted", "Main window mounted", {
        windowId,
        tabCount: tabPort.listTabs(windowId).length,
      });
      void this.events?.emit("window:loaded", { windowId });
    } catch (error) {
      this.log?.error("window.mount_failed", String(error));
    }
  }

  private handleWindowClosed(win: Window): void {
    const host = this.hosts.get(win);
    if (!host) {
      return;
    }
    this.hosts.delete(win);
    try {
      win.removeEventListener("unload", this.onWindowUnload);
    } catch {
      // Ignore.
    }
    let windowId: string | undefined;
    try {
      windowId = this.tabPort?.getWindowId(win);
    } catch {
      // Ignore.
    }
    if (windowId) {
      try {
        this.services?.tryGet<CollapseService>("collapse")?.detachWindow(windowId);
      } catch {
        // Ignore.
      }
    }
    try {
      host.dispose();
    } catch {
      // Ignore.
    }
    try {
      this.tabPort?.unregisterWindow(win);
    } catch {
      // Ignore.
    }
    this.log?.info("window.closed", "Main window closed", { windowId: windowId ?? null });
    if (windowId) {
      void this.events?.emit("window:unloaded", { windowId });
    }
    void this.stateStore?.flush().catch(() => undefined);
  }

  private executeForWindow(
    windowId: string,
    commandId: string,
    args?: Record<string, unknown>,
  ): Promise<CommandResult> {
    const bus = this.commandBus;
    if (!bus) {
      return Promise.resolve({ ok: false, error: "kernel not ready" });
    }
    let payload: any;
    if (args === undefined || args === null) {
      payload = { windowId };
    } else if (typeof args === "object" && !Array.isArray(args)) {
      payload = { windowId, ...args };
    } else {
      payload = args;
    }
    return bus.execute(commandId, payload, { windowId });
  }

  private toastAll(message: string, level: "info" | "warn" | "error" = "info"): void {
    for (const [, host] of this.hosts) {
      try {
        host.showToast(message, level);
      } catch {
        // Ignore.
      }
    }
  }

  getPreferencesBridge(): PreferencesBridge | undefined {
    return this.preferencesBridge;
  }

  /** Stable extension surface exposed as `Zotero.GroupTab.api`. */
  getPublicApi(): GroupTabPublicApi | undefined {
    return this.publicApi;
  }

  private openHubAll(tabId?: string): void {
    for (const [, host] of this.hosts) {
      try {
        host.openHub(tabId);
      } catch {
        // Ignore.
      }
    }
  }

  private openSettingsAll(): void {
    try {
      (Zotero as any).Utilities?.Internal?.openPreferences?.("group-tab-prefs");
    } catch (error) {
      this.log?.warn("ui.open_settings_failed", String(error));
    }
  }

  private refreshAll(): void {
    for (const [, host] of this.hosts) {
      try {
        host.forceRefresh();
      } catch {
        // Ignore.
      }
    }
  }

  private resolveBaseDir(): string {
    try {
      if (Zotero.DataDirectory?.dir) {
        return PathUtils.join(Zotero.DataDirectory.dir, "group-tab");
      }
    } catch {
      // Fall through to profile directory.
    }
    const profileDir = Services.dirsvc.get("ProfD", Components.interfaces.nsIFile).path;
    return PathUtils.join(profileDir, "group-tab");
  }
}
