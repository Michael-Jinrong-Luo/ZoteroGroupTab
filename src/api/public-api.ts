import type { PaletteProvider, PaletteService } from "../core/palette";
import type { WindowSnapshot } from "../core/domain/types";
import type { CommandResult, Disposable, SlotContribution, UiContext } from "../kernel/contracts";
import type { CommandBus } from "../kernel/command-bus";
import { DisposableStore, toDisposable } from "../kernel/disposables";
import type { EventBus } from "../kernel/event-bus";
import type { Registry } from "../kernel/registry";
import type { ServiceContainer } from "../kernel/services";
import type { GroupsService } from "../features/groups-core/types";

/** Stable public API version (bump only for breaking changes). */
export const PUBLIC_API_VERSION = 1;

export interface PublicExtensionInfo {
  id: string;
  name?: string;
  version?: string;
}

export interface PublicCommandContext {
  windowId?: string;
  execute(commandId: string, args?: Record<string, unknown>): Promise<CommandResult>;
  toast(message: string, level?: "info" | "warn"): void;
}

export interface PublicCommandDefinition {
  id: string;
  /** FTL message id or plain label. */
  title: string;
  description?: string;
  palette?: boolean;
  run(args: any, ctx: PublicCommandContext): unknown | Promise<unknown>;
}

export interface PublicMenuDefinition {
  id: string;
  surface: "group" | "tab";
  /** FTL message id or plain label. */
  label: string;
  commandId: string;
  args?: Record<string, unknown> | ((context: Record<string, any>) => Record<string, unknown>);
  when?: (context: Record<string, any>, ctx: any) => boolean;
  priority?: number;
  danger?: boolean;
  separatorBefore?: boolean;
}

export interface PublicSlotDefinition {
  id: string;
  slot: string;
  title?: string;
  icon?: string;
  priority?: number;
  when?: (context: any) => boolean;
  render(context: any): any;
}

export interface PublicExtensionApi {
  readonly id: string;
  readonly owner: string;
  readonly apiVersion: number;
  readonly disposed: boolean;
  registerCommand(def: PublicCommandDefinition): Disposable;
  registerMenu(def: PublicMenuDefinition): Disposable;
  registerSlot(def: PublicSlotDefinition): Disposable;
  registerPaletteProvider(def: PaletteProvider): Disposable;
  registerSettingsSection(def: Record<string, unknown>): Disposable;
  on(event: string, handler: (payload: any) => void | Promise<void>): Disposable;
  before(event: string, handler: (payload: any) => any): Disposable;
  execute(
    commandId: string,
    args?: Record<string, unknown>,
    windowId?: string,
  ): Promise<CommandResult>;
  toast(message: string, level?: "info" | "warn"): void;
  getWindowIds(): string[];
  getSnapshot(windowId: string): WindowSnapshot | null;
  dispose(): void;
}

/**
 * Stable extension surface exposed as `Zotero.GroupTab.api`. Third-party
 * plugins create one scoped extension and register commands / menus / slots /
 * palette providers / event hooks. Disposing the extension removes only its
 * own contributions, never the core features.
 */
export interface GroupTabPublicApi {
  readonly apiVersion: number;
  createExtension(info: PublicExtensionInfo): PublicExtensionApi;
  extensions(): Array<PublicExtensionInfo & { owner: string }>;
  execute(
    commandId: string,
    args?: Record<string, unknown>,
    windowId?: string,
  ): Promise<CommandResult>;
  getWindowIds(): string[];
  getSnapshot(windowId: string): WindowSnapshot | null;
}

export interface PublicApiDeps {
  registry: Registry;
  events: EventBus;
  services: ServiceContainer;
  commandBus: CommandBus;
}

const EXTENSION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export class GroupTabPublicApiImpl implements GroupTabPublicApi {
  readonly apiVersion = PUBLIC_API_VERSION;
  private readonly deps: PublicApiDeps;
  private readonly extensionsById = new Map<
    string,
    { info: PublicExtensionInfo; api: PublicExtensionApi }
  >();

  constructor(deps: PublicApiDeps) {
    this.deps = deps;
  }

  extensions(): Array<PublicExtensionInfo & { owner: string }> {
    return [...this.extensionsById.values()].map(({ info }) => ({
      ...info,
      owner: `ext:${info.id}`,
    }));
  }

  execute(
    commandId: string,
    args: Record<string, unknown> = {},
    windowId?: string,
  ): Promise<CommandResult> {
    return this.deps.commandBus.execute(commandId, args ?? {}, windowId ? { windowId } : {});
  }

  getWindowIds(): string[] {
    try {
      return (this.deps.services.tryGet<any>("tabPort")?.listWindows?.() ?? []).map(
        (ref: any) => String(ref.windowId),
      );
    } catch {
      return [];
    }
  }

  getSnapshot(windowId: string): WindowSnapshot | null {
    try {
      return (
        this.deps.services.tryGet<GroupsService>("groups")?.getWindowSnapshot(windowId) ?? null
      );
    } catch {
      return null;
    }
  }

  createExtension(info: PublicExtensionInfo): PublicExtensionApi {
    const apiImpl = this;
    const id = String(info?.id ?? "").trim();
    if (!id || !EXTENSION_ID_RE.test(id)) {
      throw new Error(
        "Extension id must start with a letter/digit and contain only letters, digits, '.', '_' or '-'",
      );
    }
    if (this.extensionsById.has(id)) {
      throw new Error(`Extension '${id}' is already registered`);
    }
    const owner = `ext:${id}`;
    const store = new DisposableStore();
    let disposed = false;
    const { registry, events, services, commandBus } = this.deps;
    const ui = () => services.tryGet<UiContext>("ui");

    const ensureActive = (): void => {
      if (disposed) {
        throw new Error(`Extension '${id}' has been disposed`);
      }
    };

    const wrapCommand = (def: PublicCommandDefinition): Record<string, unknown> => {
      if (!def?.id || !def.title || typeof def.run !== "function") {
        throw new Error("registerCommand requires id, title and run()");
      }
      return {
        id: def.id,
        title: def.title,
        ...(def.description ? { description: def.description } : {}),
        ...(def.palette !== undefined ? { palette: def.palette } : {}),
        run: (args: any, kernelCtx: any) =>
          def.run(args, {
            windowId: kernelCtx.windowId,
            execute: (commandId, callArgs) =>
              commandBus.execute(commandId, callArgs ?? {}, kernelCtx.windowId ? { windowId: kernelCtx.windowId } : {}),
            toast: (message, level) => ui()?.toast(message, level),
          }),
      };
    };

    const ext: PublicExtensionApi = {
      id,
      owner,
      apiVersion: PUBLIC_API_VERSION,
      get disposed() {
        return disposed;
      },
      registerCommand(def) {
        ensureActive();
        const contribution = wrapCommand(def);
        registry.register("commands", owner, contribution);
        return toDisposable(() => registry.unregister("commands", def.id));
      },
      registerMenu(def) {
        ensureActive();
        if (!def?.id || !def.label || !def.commandId) {
          throw new Error("registerMenu requires id, label and commandId");
        }
        registry.register("menus", owner, def);
        return toDisposable(() => registry.unregister("menus", def.id));
      },
      registerSlot(def) {
        ensureActive();
        if (!def?.id || !def.slot || typeof def.render !== "function") {
          throw new Error("registerSlot requires id, slot and render()");
        }
        registry.register("slots", owner, def as unknown as SlotContribution);
        return toDisposable(() => registry.unregister("slots", def.id));
      },
      registerPaletteProvider(def) {
        ensureActive();
        if (!def?.id || typeof def.search !== "function") {
          throw new Error("registerPaletteProvider requires id and search()");
        }
        const palette = services.tryGet<PaletteService>("palette");
        if (!palette) {
          throw new Error("The palette service is not available");
        }
        const disposable = palette.registerProvider({
          ...def,
          id: `${id}:${def.id}`,
        });
        store.add(disposable);
        return disposable;
      },
      registerSettingsSection(def) {
        ensureActive();
        if (!def?.id) {
          throw new Error("registerSettingsSection requires an id");
        }
        registry.register("settingsSections", owner, def);
        return toDisposable(() => registry.unregister("settingsSections", String(def.id)));
      },
      on(event, handler) {
        ensureActive();
        const disposable = events.on(event, handler);
        store.add(disposable);
        return disposable;
      },
      before(event, handler) {
        ensureActive();
        const disposable = events.before(event, handler);
        store.add(disposable);
        return disposable;
      },
      execute(commandId, args = {}, windowId) {
        ensureActive();
        return commandBus.execute(
          commandId,
          args ?? {},
          windowId ? { windowId } : {},
        );
      },
      toast(message, level) {
        ui()?.toast(message, level);
      },
      getWindowIds: () => this.getWindowIds(),
      getSnapshot: (windowId) => this.getSnapshot(windowId),
      dispose() {
        if (disposed) {
          return;
        }
        disposed = true;
        try {
          store.dispose();
        } catch {
          // Ignore cleanup failures.
        }
        registry.unregisterOwner(owner);
        apiImpl.extensionsById.delete(id);
      },
    };

    this.extensionsById.set(id, { info: { ...info, id }, api: ext });
    return ext;
  }
}
