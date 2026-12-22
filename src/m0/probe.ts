const TAB_API_METHODS = [
  "add",
  "addLibraryTab",
  "close",
  "closeAll",
  "select",
  "move",
  "setPinned",
  "unpin",
  "getTabInfo",
  "getState",
  "restoreState",
  "setTabData",
  "getTabIDsByItemID",
  "getTabIDByItemID",
  "moveToWindow",
  "unload",
  "unloadUnusedTabs",
  "undoClose",
  "canUnload",
  "isLibraryTab",
] as const;

const DOM_SELECTORS = [
  "#tab-bar-container",
  "#tab-bar",
  "#tabs-deck",
  "#zotero-tabs-menu-panel",
  "[role='tab']",
  "[role='tablist']",
  ".tab",
  ".tab[data-id]",
  "[data-id]",
  ".tab-bar",
  "tab-bar",
  "[data-tab-id]",
  "[data-tabid]",
  "[id^='tab-']",
] as const;

export interface ProbeMeta {
  pluginVersion: string;
  zoteroVersion: string;
  platformVersion?: string;
  dataDir?: string;
  reason: "auto" | "manual";
}

function describeElement(element: Element | null): Record<string, unknown> | null {
  if (!element) {
    return null;
  }
  const attrs: Record<string, string> = {};
  for (const name of [
    "id",
    "class",
    "role",
    "data-id",
    "data-tab-id",
    "data-tabid",
    "aria-selected",
  ]) {
    const value = element.getAttribute(name);
    if (value !== null) {
      attrs[name] = value.length > 120 ? `${value.slice(0, 120)}…` : value;
    }
  }
  const rect = element.getBoundingClientRect();
  return {
    tag: element.tagName.toLowerCase(),
    attrs,
    rect: {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    },
    childCount: element.children.length,
  };
}

function outline(
  element: Element,
  depth = 0,
  budget: { left: number } = { left: 90 },
): Record<string, unknown> {
  const node = describeElement(element) ?? { tag: "unknown" };
  if (depth >= 5 || budget.left <= 0) {
    return node;
  }
  const children: Record<string, unknown>[] = [];
  for (const child of Array.from(element.children)) {
    if (budget.left <= 0) {
      break;
    }
    budget.left -= 1;
    children.push(outline(child, depth + 1, budget));
  }
  if (children.length) {
    node.children = children;
  }
  return node;
}

function safeGetState(tabApi: any): unknown[] {
  try {
    const state = tabApi.getState?.();
    return Array.isArray(state) ? state : [];
  } catch {
    return [];
  }
}

export function collectDomInfo(doc: Document): Record<string, unknown> {
  const counts: Record<string, number> = {};
  for (const selector of DOM_SELECTORS) {
    try {
      counts[selector] = doc.querySelectorAll(selector).length;
    } catch {
      counts[selector] = -1;
    }
  }

  const container = doc.querySelector("#tab-bar-container");
  const parent = container?.parentElement ?? null;
  const containerParentStyle = parent
    ? (() => {
        const style = parent.ownerDocument.defaultView?.getComputedStyle(parent);
        return style
          ? {
              display: style.display,
              position: style.position,
              overflow: style.overflow,
              height: style.height,
            }
          : null;
      })()
    : null;

  const tabNodes = Array.from(
    new Set<Element>([
      ...Array.from(doc.querySelectorAll("[role='tab']")),
      ...Array.from(doc.querySelectorAll("[data-tab-id]")),
      ...Array.from(doc.querySelectorAll("[data-id]")),
      ...Array.from(doc.querySelectorAll(".tab")),
    ]),
  );

  const dataIdNodes = Array.from(doc.querySelectorAll(".tab[data-id]"));
  const wrapperDataIdNodes = Array.from(doc.querySelectorAll(".tabs-wrapper .tab[data-id]"));
  const pinnedDataIdNodes = Array.from(doc.querySelectorAll(".pinned-tabs .tab[data-id]"));
  const stableAttribute = dataIdNodes.length
    ? "data-id"
    : tabNodes.some((node) => node.hasAttribute("data-tab-id"))
      ? "data-tab-id"
      : tabNodes.some((node) => node.hasAttribute("data-tabid"))
        ? "data-tabid"
        : null;

  return {
    selectors: counts,
    container: describeElement(container),
    containerParent: describeElement(parent),
    containerParentStyle,
    containerOutline: container ? outline(container) : null,
    tabNodeCount: tabNodes.length,
    tabNodeSamples: tabNodes.slice(0, 8).map((node) => describeElement(node)),
    dataIdNodeCount: dataIdNodes.length,
    wrapperDataIdNodeCount: wrapperDataIdNodes.length,
    pinnedDataIdNodeCount: pinnedDataIdNodes.length,
    dataIdSamples: (wrapperDataIdNodes.length ? wrapperDataIdNodes : dataIdNodes)
      .slice(0, 8)
      .map((node) => node.getAttribute("data-id")),
    stableTabAttribute: stableAttribute,
    hasStableTabAttribute: stableAttribute !== null,
  };
}

export function collectTabApiInfo(win: Window): Record<string, unknown> {
  const tabApi = win.Zotero_Tabs;
  if (!tabApi) {
    return { available: false };
  }

  const methods: Record<string, boolean> = {};
  for (const name of TAB_API_METHODS) {
    methods[name] = typeof tabApi[name] === "function";
  }

  const tabs: any[] = Array.isArray(tabApi._tabs) ? tabApi._tabs : [];
  const first = tabs[0];
  const state = safeGetState(tabApi);
  const firstState = state[0] as Record<string, unknown> | undefined;

  let hookActions: Record<string, string[]> = {};
  try {
    if (tabApi.tabHooks && typeof tabApi.tabHooks === "object") {
      hookActions = Object.fromEntries(
        Object.entries(tabApi.tabHooks).map(([action, hooks]) => [
          action,
          hooks && typeof hooks === "object" ? Object.keys(hooks) : [],
        ]),
      );
    }
  } catch {
    hookActions = {};
  }

  return {
    available: true,
    windowID: tabApi.windowID ?? null,
    selectedID: tabApi.selectedID ?? null,
    selectedType: tabApi.selectedType ?? null,
    numTabs: tabApi.numTabs ?? tabs.length,
    methods,
    privateTabsArray: Array.isArray(tabApi._tabs),
    privateTabsCount: tabs.length,
    firstTabShape: first
      ? {
          keys: Object.keys(first),
          type: first.type ?? null,
          pinned: Boolean(first.pinned),
          closable: first.closable ?? null,
          movable: first.movable ?? null,
          dataKeys: first.data && typeof first.data === "object" ? Object.keys(first.data) : [],
        }
      : null,
    stateCount: state.length,
    firstStateKeys: firstState ? Object.keys(firstState) : [],
    firstStateDataType: firstState ? typeof firstState.data : null,
    firstStateDataKeys:
      firstState && firstState.data && typeof firstState.data === "object"
        ? Object.keys(firstState.data as Record<string, unknown>)
        : [],
    hookActions,
    loadableTypes: Array.isArray(tabApi._loadableTypes) ? tabApi._loadableTypes : null,
    hasTabHooks: Boolean(tabApi.tabHooks),
  };
}

export function collectWindowProbe(win: Window, label: string): Record<string, unknown> {
  let doc: Document | null = null;
  try {
    doc = win.document;
  } catch {
    doc = null;
  }
  return {
    label,
    tabApi: collectTabApiInfo(win),
    dom: doc ? collectDomInfo(doc) : null,
    // Read-only capability signal for the future group-collapse feature.
    collapseProbe: doc
      ? {
          hasTabNodes:
            doc.querySelectorAll("[role='tab'], [data-tab-id], [data-id], .tab").length > 0,
          canInjectStyle: typeof doc.createElement === "function",
          // Hiding real tabs is intentionally not attempted during M0 auto probe.
          hideAttempted: false,
        }
      : null,
  };
}

export function buildProbeReport(
  win: Window | null,
  meta: ProbeMeta,
): Record<string, unknown> {
  return {
    kind: "grouptab-m0-probe",
    formatVersion: 1,
    generatedAt: new Date().toISOString(),
    reason: meta.reason,
    environment: {
      pluginVersion: meta.pluginVersion,
      zoteroVersion: meta.zoteroVersion,
      platformVersion: meta.platformVersion ?? null,
      dataDir: meta.dataDir ?? null,
    },
    window: win ? collectWindowProbe(win, "primary") : null,
    notes: [
      "No tab titles or item content are included in this report.",
      "tab.data persistence across restart is not mutated or verified by the auto probe.",
    ],
  };
}
