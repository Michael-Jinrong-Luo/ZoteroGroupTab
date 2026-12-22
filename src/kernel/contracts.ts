import type { Disposable, DisposableStore } from "./disposables";
import type { EmitResult, EventBus, Interceptor, Observer } from "./event-bus";
import type { ScopedLogger } from "./logger";
import type { ServiceContainer } from "./services";

export type { Disposable } from "./disposables";

export interface Capabilities {
  /** tab.data survives a Zotero session save/restart. */
  tabDataPersist: boolean;
  /** CSS-based hiding of native tab nodes works in the current window. */
  hideTabs: boolean;
  /** Native tab reordering via Zotero_Tabs.move. */
  moveTabs: boolean;
  /** Zotero.MenuManager is available (Zotero 8+). */
  menuManager: boolean;
  /** Zotero_Tabs.undoClose reopens reader/note tabs. */
  sessionUndoClose: boolean;
  /** Plugin FTL registration is available. */
  ftl: boolean;
  /** More than one main window can be tracked. */
  multiWindow: boolean;
}

export interface L10n {
  readonly locale: string;
  t(id: string, args?: Record<string, string | number>): string;
}

export interface CommandResult<T = unknown> {
  ok: boolean;
  value?: T;
  error?: string;
  cancelled?: boolean;
  reason?: string;
  opId?: string;
}

export interface CommandRunContext {
  l10n: L10n;
  services: ServiceContainer;
  events: EventBus;
  logger: ScopedLogger;
  capabilities: Capabilities;
  windowId?: string;
}

export interface CommandContribution {
  /** Globally unique command id, e.g. `group.create`. */
  id: string;
  /** FTL message id used as the command title. */
  title: string;
  description?: string;
  run(args: any, ctx: CommandRunContext): unknown | Promise<unknown>;
  when?: (args: any, ctx: CommandRunContext) => boolean;
  undoable?: boolean;
  /** Opt-in flag: expose this command in the quick switcher / command palette. */
  palette?: boolean;
}

export type MenuSurface = "group" | "tab";

export interface MenuContribution {
  id: string;
  surface: MenuSurface;
  /** FTL message id. */
  label: string;
  commandId: string;
  args?: Record<string, unknown> | ((context: any) => Record<string, unknown>);
  when?: (context: any, cmdCtx: CommandRunContext) => boolean;
  priority?: number;
  danger?: boolean;
  separatorBefore?: boolean;
}

export type SlotId =
  | "tabbar.overlay"
  | "tabbar.groupChip.after"
  | "panel.group.header"
  | "panel.group.sections"
  | "panel.global.sections"
  | "hub.panels"
  | "contextMenu.group"
  | "contextMenu.tab"
  | "palette.providers"
  | "prefs.sections"
  | "statusbar.items"
  | "diagnostics.sections";

export type SlotContent =
  | Node
  | string
  | { node: Node; dispose?: () => void }
  | null
  | undefined;

export interface SlotContribution {
  slot: SlotId;
  id: string;
  /** FTL message id used as the tab title for `hub.panels` contributions. */
  title?: string;
  /** Icon name for `hub.panels` tabs (see ui/icons.ts). */
  icon?: string;
  priority?: number;
  when?: (context: any) => boolean;
  render(context: any): SlotContent;
}

export interface EventHookContribution {
  event: string;
  type: "on" | "before";
  priority?: number;
  handler: Observer<any> | Interceptor<any>;
}

export type SettingType = "boolean" | "string" | "number" | "enum";

export interface SettingDefinition {
  key: string;
  type: SettingType;
  default: unknown;
  /** FTL message id. */
  label: string;
  description?: string;
  options?: Array<{ value: string; label: string }>;
  scope?: "global" | "window";
}

export interface SettingsSectionContribution {
  id: string;
  /** FTL message id. */
  title: string;
  order?: number;
}

export type ContributionKind =
  | "commands"
  | "menus"
  | "slots"
  | "events"
  | "settingsSections"
  | "rulePredicates"
  | "ruleActions"
  | "exporters"
  | "importers"
  | "paletteProviders"
  | "tabBadges"
  | "migrations";

export interface OwnedContribution {
  id: string;
  owner: string;
  priority?: number;
}

export interface FeatureModule {
  id: string;
  name: string;
  version: string;
  requires?: string[];
  optional?: string[];
  enabledByDefault?: boolean;
  experimental?: boolean;
  /** Protected modules cannot be disabled at runtime. */
  protected?: boolean;

  settings?: SettingDefinition[];
  commands?: CommandContribution[];
  menus?: MenuContribution[];
  slots?: SlotContribution[];
  events?: EventHookContribution[];

  setup(ctx: FeatureContext): void | Promise<void>;
}

export interface FeatureStorage<T> {
  get(): T;
  update(mutator: (draft: T) => void | T, options?: { immediate?: boolean }): Promise<T>;
  subscribe(listener: (next: T) => void): Disposable;
}

export interface FeatureSettings {
  get<T = unknown>(key: string): T;
  set(key: string, value: unknown): void;
  subscribe(key: string, listener: (value: unknown) => void): Disposable;
}

export interface UiContext {
  /** Shows a short non-blocking notice in all open windows. */
  toast(message: string, level?: "info" | "warn" | "error"): void;
  /** Executes a command through the command bus. */
  execute<T = unknown>(commandId: string, args?: unknown): Promise<CommandResult<T>>;
  /** Re-renders Group Tab UI in all windows. */
  refresh(): void;
  /** Opens the tools hub dialog (optionally on a specific panel id). */
  openHub?(tabId?: string): void;
  /** Opens Zotero Settings at the Group Tab pane. */
  openSettings?(): void;
}

export interface FeatureEvents {
  on<T>(event: string, handler: Observer<T>): Disposable;
  once<T>(event: string, handler: Observer<T>): Disposable;
  before<T>(event: string, handler: Interceptor<T>, options?: { priority?: number }): Disposable;
  emit<T extends Record<string, unknown>>(event: string, payload: T): Promise<EmitResult<T>>;
}

export interface FeatureServices {
  provide<T>(id: string, value: T): Disposable;
  get<T>(id: string): T;
  tryGet<T>(id: string): T | undefined;
  has(id: string): boolean;
}

export interface FeatureContext {
  readonly featureId: string;
  readonly logger: ScopedLogger;
  readonly events: FeatureEvents;
  readonly services: FeatureServices;
  readonly storage: FeatureStorageNamespace;
  readonly settings: FeatureSettings;
  readonly l10n: L10n;
  readonly ui: UiContext;
  readonly capabilities: Capabilities;
  readonly disposables: DisposableStore;
}

export interface FeatureStorageNamespace {
  namespace<T>(
    id: string,
    spec: {
      schemaVersion: number;
      defaultData: T;
      migrations?: Array<{ to: number; migrate: (old: any) => any }>;
    },
  ): FeatureStorage<T>;
}
