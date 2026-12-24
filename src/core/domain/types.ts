import {
  DEFAULT_LARGE_PREVIEW_SHORTCUT,
  normalizePreviewShortcut,
} from "../preview-shortcut";

export type GroupId = string;
export type TabId = string;
export type WindowId = string;

export type GroupColorToken =
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "teal"
  | "blue"
  | "purple"
  | "pink"
  | "gray";

export const GROUP_COLORS: readonly GroupColorToken[] = [
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
  "gray",
];

export const GROUP_COLOR_HEX: Record<GroupColorToken, string> = {
  red: "#d64545",
  orange: "#d97a2b",
  yellow: "#c79a1a",
  green: "#3f8f4f",
  teal: "#1f9388",
  blue: "#3b73d9",
  purple: "#7a5bd0",
  pink: "#c74d8b",
  gray: "#6b7280",
};

export function isGroupColor(value: unknown): value is GroupColorToken {
  return typeof value === "string" && (GROUP_COLORS as readonly string[]).includes(value);
}

export interface Group {
  id: GroupId;
  name: string;
  color: GroupColorToken;
  icon?: string;
  parentId?: GroupId;
  order: number;
  collapsed: boolean;
  locked: boolean;
  description?: string;
  createdAt: number;
  updatedAt: number;
}

export type TabKind = "reader" | "note" | "library";

export interface TabDescriptor {
  kind: TabKind;
  itemID?: number;
  title: string;
  icon?: string;
}

export interface TabBinding {
  windowId: WindowId;
  tabId: TabId;
  groupId: GroupId;
  order: number;
  descriptor: TabDescriptor;
  boundAt: number;
  orphaned?: boolean;
}

export interface TabHint {
  groupId: GroupId;
  order: number;
  v: 1;
}

export interface TabSnapshot {
  tabId: TabId;
  kind: TabKind;
  rawType: string;
  itemID?: number;
  title: string;
  icon?: string;
  pinned: boolean;
  selected: boolean;
  hint: TabHint | null;
  index: number;
}

export interface GroupView {
  group: Group;
  members: TabBinding[];
  memberCount: number;
}

export interface WindowSnapshot {
  windowId: WindowId;
  groups: GroupView[];
  bindings: TabBinding[];
  ungrouped: TabSnapshot[];
  pinned: TabSnapshot[];
  liveTabs: TabSnapshot[];
  orphanedCount: number;
  selectedTabId: TabId | null;
}

export interface UiState {
  panelDock: "left" | "right" | "bottom";
  panelOpen: boolean;
  panelWidth: number;
  panelHeight: number;
  /** Show hover preview cards for tabs in the sidebar and native tab bar. */
  previewEnabled: boolean;
  /**
   * Key or key combination held while a hover preview is showing to switch to
   * the large/high-resolution preview (e.g. "Tab" or "Tab+A").
   */
  previewLargeKey: string;
  /**
   * Last dragged position (viewport CSS px) of the floating "Show panel"
   * button. `null` keeps the default right/top anchor and lets it follow the
   * window's right edge.
   */
  launcherPosition?: { left: number; top: number } | null;
}

export interface CoreState {
  groups: Record<GroupId, Group>;
  bindings: Record<WindowId, Record<TabId, TabBinding>>;
  ui: UiState;
}

export interface FeatureEnvelope {
  schemaVersion: number;
  data: unknown;
}

export interface StateFile {
  schemaVersion: number;
  revision: number;
  savedAt: number;
  core: CoreState;
  ext: Record<string, FeatureEnvelope>;
}

export const CURRENT_SCHEMA_VERSION = 1;

export function createDefaultUiState(): UiState {
  return {
    panelDock: "right",
    panelOpen: true,
    panelWidth: 320,
    panelHeight: 240,
    previewEnabled: true,
    previewLargeKey: DEFAULT_LARGE_PREVIEW_SHORTCUT,
    launcherPosition: null,
  };
}

export function createEmptyState(now = Date.now()): StateFile {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    revision: 0,
    savedAt: now,
    core: {
      groups: {},
      bindings: {},
      ui: createDefaultUiState(),
    },
    ext: {},
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function normalizeTabDescriptor(value: unknown, fallbackTitle = ""): TabDescriptor {
  const raw = (value ?? {}) as Record<string, unknown>;
  const kind: TabKind =
    raw.kind === "reader" || raw.kind === "note" || raw.kind === "library" ? raw.kind : "library";
  const descriptor: TabDescriptor = {
    kind,
    title: typeof raw.title === "string" ? raw.title : fallbackTitle,
  };
  if (typeof raw.itemID === "number" && Number.isFinite(raw.itemID)) {
    descriptor.itemID = raw.itemID;
  }
  if (typeof raw.icon === "string") {
    descriptor.icon = raw.icon;
  }
  return descriptor;
}

/**
 * Defensive normalization of state read from disk. Unknown/invalid entries are
 * dropped individually so one corrupt record cannot lose the whole file.
 */
export function normalizeState(raw: unknown, now = Date.now()): StateFile {
  const base = createEmptyState(now);
  if (!raw || typeof raw !== "object") {
    return base;
  }
  const input = raw as Record<string, any>;
  const result = base;
  result.schemaVersion =
    typeof input.schemaVersion === "number" && Number.isFinite(input.schemaVersion)
      ? input.schemaVersion
      : CURRENT_SCHEMA_VERSION;
  result.revision =
    typeof input.revision === "number" && Number.isFinite(input.revision) ? input.revision : 0;
  result.savedAt =
    typeof input.savedAt === "number" && Number.isFinite(input.savedAt) ? input.savedAt : now;

  const core = input.core && typeof input.core === "object" ? input.core : {};
  const groups = core.groups && typeof core.groups === "object" ? core.groups : {};
  for (const [id, value] of Object.entries(groups)) {
    if (!value || typeof value !== "object") {
      continue;
    }
    const g = value as Record<string, any>;
    if (typeof g.id !== "string" || typeof g.name !== "string") {
      continue;
    }
    result.core.groups[id] = {
      id: g.id,
      name: g.name,
      color: isGroupColor(g.color) ? g.color : "blue",
      ...(typeof g.icon === "string" ? { icon: g.icon } : {}),
      ...(typeof g.parentId === "string" ? { parentId: g.parentId } : {}),
      order: typeof g.order === "number" && Number.isFinite(g.order) ? g.order : 0,
      collapsed: Boolean(g.collapsed),
      locked: Boolean(g.locked),
      ...(typeof g.description === "string" ? { description: g.description } : {}),
      createdAt: typeof g.createdAt === "number" ? g.createdAt : now,
      updatedAt: typeof g.updatedAt === "number" ? g.updatedAt : now,
    };
  }

  const bindings = core.bindings && typeof core.bindings === "object" ? core.bindings : {};
  for (const [windowId, byTab] of Object.entries(bindings)) {
    if (!byTab || typeof byTab !== "object") {
      continue;
    }
    const windowBindings: Record<string, TabBinding> = {};
    for (const [tabId, value] of Object.entries(byTab as Record<string, unknown>)) {
      if (!value || typeof value !== "object") {
        continue;
      }
      const b = value as Record<string, any>;
      if (typeof b.groupId !== "string" || typeof b.tabId !== "string") {
        continue;
      }
      if (!result.core.groups[b.groupId]) {
        continue;
      }
      windowBindings[tabId] = {
        windowId,
        tabId: b.tabId,
        groupId: b.groupId,
        order: typeof b.order === "number" && Number.isFinite(b.order) ? b.order : 0,
        descriptor: normalizeTabDescriptor(b.descriptor),
        boundAt: typeof b.boundAt === "number" ? b.boundAt : now,
        ...(b.orphaned ? { orphaned: true } : {}),
      };
    }
    if (Object.keys(windowBindings).length) {
      result.core.bindings[windowId] = windowBindings;
    }
  }

  const ui = core.ui && typeof core.ui === "object" ? core.ui : {};
  const rawLauncher = (ui as any).launcherPosition;
  const launcherPosition =
    rawLauncher &&
    typeof rawLauncher === "object" &&
    Number.isFinite(rawLauncher.left) &&
    Number.isFinite(rawLauncher.top)
      ? { left: Math.round(rawLauncher.left), top: Math.round(rawLauncher.top) }
      : null;
  result.core.ui = {
    panelDock:
      ui.panelDock === "left" || ui.panelDock === "bottom" || ui.panelDock === "right"
        ? ui.panelDock
        : "right",
    panelOpen: ui.panelOpen !== false,
    panelWidth:
      typeof ui.panelWidth === "number" && ui.panelWidth >= 220 && ui.panelWidth <= 640
        ? ui.panelWidth
        : 320,
    panelHeight:
      typeof ui.panelHeight === "number" && ui.panelHeight >= 140 && ui.panelHeight <= 640
        ? ui.panelHeight
        : 240,
    previewEnabled: ui.previewEnabled !== false,
    previewLargeKey: normalizePreviewShortcut(ui.previewLargeKey),
    launcherPosition,
  };

  const ext = input.ext && typeof input.ext === "object" ? input.ext : {};
  for (const [id, envelope] of Object.entries(ext)) {
    if (!envelope || typeof envelope !== "object") {
      continue;
    }
    const e = envelope as Record<string, any>;
    result.ext[id] = {
      schemaVersion: typeof e.schemaVersion === "number" ? e.schemaVersion : 1,
      data: e.data === undefined ? null : clone(e.data),
    };
  }

  return result;
}

export function cloneState(state: StateFile): StateFile {
  return clone(state);
}
