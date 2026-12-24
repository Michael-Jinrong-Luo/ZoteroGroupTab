import type { GroupsService } from "../features/groups-core/types";
import type { CollapseService } from "../features/group-collapse/service";
import type { TabPort } from "../core/ports";
import type { SelectionService } from "../core/selection";
import type { Group } from "../core/domain/types";
import type { CommandResult } from "../kernel/contracts";
import type { FeatureManager } from "../kernel/feature-manager";
import type { ScopedLogger } from "../kernel/logger";
import type { Registry } from "../kernel/registry";
import type { ServiceContainer } from "../kernel/services";
import type { StateStore } from "../kernel/state-store";

export interface SmokeDeps {
  baseDir: string;
  win: Window;
  windowId: string;
  services: ServiceContainer;
  logger: ScopedLogger;
  execute(commandId: string, args?: Record<string, unknown>): Promise<CommandResult>;
  quit(): void;
}

interface StepResult {
  name: string;
  ok: boolean;
  detail?: string;
  error?: string;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(probe: () => T | null | undefined | false, timeoutMs: number): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = probe();
    if (value) {
      return value;
    }
    await delay(80);
  }
  return probe() || null;
}

/** Sample a canvas and report whether it has any non-white pixels. */
function canvasHasInk(canvas: HTMLCanvasElement): boolean {
  try {
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) {
      return false;
    }
    const probe = canvas.ownerDocument.createElement("canvas");
    probe.width = 48;
    probe.height = 48;
    const ctx = probe.getContext("2d", { willReadFrequently: true } as any) as
      | CanvasRenderingContext2D
      | null;
    if (!ctx) {
      return true;
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 48, 48);
    ctx.drawImage(canvas, 0, 0, 48, 48);
    const data = ctx.getImageData(0, 0, 48, 48).data;
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (
        (data[i] ?? 255) < 248 ||
        (data[i + 1] ?? 255) < 248 ||
        (data[i + 2] ?? 255) < 248
      ) {
        dark += 1;
      }
    }
    probe.width = 0;
    probe.height = 0;
    return dark >= 8;
  } catch {
    return true;
  }
}

/**
 * M1 real-machine smoke test, enabled only by the hidden pref
 * `extensions.grouptab.m1.selfTest`. It exercises the real Zotero window,
 * writes `m1-selftest.json` to the data directory, cleans up its own notes and
 * group, and optionally quits Zotero (`extensions.grouptab.m1.selfTestQuit`).
 */
export async function runM1Smoke(deps: SmokeDeps): Promise<void> {
  const { win, windowId, services, logger } = deps;
  const doc = win.document;
  const tabPort = services.get<TabPort>("tabPort");
  const groups = services.get<GroupsService>("groups");
  const stateStore = services.get<StateStore>("stateStore");
  const registry = services.get<Registry>("registry");
  const features = services.get<FeatureManager>("features");
  const collapse = services.tryGet<CollapseService>("collapse");
  const selection = services.get<SelectionService>("selection");

  const steps: StepResult[] = [];
  const step = async (name: string, fn: () => Promise<string | void> | string | void): Promise<void> => {
    try {
      const detail = await fn();
      steps.push({ name, ok: true, ...(detail ? { detail } : {}) });
      logger.info("smoke.step", "Step passed", { step: name, ...(detail ? { detail } : {}) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      steps.push({ name, ok: false, error: message });
      logger.error("smoke.step_failed", "Step failed", { step: name, error: message });
    }
  };
  const assert: (condition: unknown, message: string) => asserts condition = (
    condition: unknown,
    message: string,
  ): void => {
    if (!condition) {
      throw new Error(message);
    }
  };

  const report: Record<string, any> = {
    kind: "grouptab-m1-selftest",
    formatVersion: 1,
    generatedAt: new Date().toISOString(),
    environment: {
      zoteroVersion: String(Zotero.version ?? "unknown"),
      platformVersion: String(Services.appinfo?.platformVersion ?? "unknown"),
      locale: String(Zotero.locale ?? "unknown"),
      windowId,
      pluginVersion: String(Zotero.GroupTab ? "0.4.0" : "unknown"),
    },
    steps,
    passed: false,
  };

  const createdNoteIds: number[] = [];
  let group: Group | undefined;
  let tabA: string | undefined;
  let tabB: string | undefined;
  let diagPath: string | undefined;

  try {
    await step("ui.mounted", () => {
      assert(doc.getElementById("grouptab-panel"), "panel missing");
      assert(doc.getElementById("grouptab-root"), "overlay root missing");
      assert(doc.getElementById("grouptab-ui-style"), "ui style missing");
      const panel = doc.getElementById("grouptab-panel");
      return `panelDock=${doc.documentElement.getAttribute("data-gt-dock")} panelHidden=${panel?.hidden}`;
    });

    await step("features.active", () => {
      const states = Object.fromEntries(features.states().map((state) => [state.id, state.status]));
      assert(states["groups-core"] === "active", "groups-core not active");
      assert(states["group-collapse"] === "active", "group-collapse not active");
      assert(states["group-lock"] === "active", "group-lock not active");
      assert(states["tab-menu"] === "active", "tab-menu not active");
      assert(states["recovery-center"] === "active", "recovery-center not active");
      assert(states["workspaces"] === "active", "workspaces not active");
      assert(states["reading-queue"] === "active", "reading-queue not active");
      assert(states["group-sort"] === "active", "group-sort not active");
      assert(states["duplicate-tabs"] === "active", "duplicate-tabs not active");
      assert(states["batch-open"] === "active", "batch-open not active");
      assert(states["quick-switcher"] === "active", "quick-switcher not active");
      assert(states["group-hotkeys"] === "active", "group-hotkeys not active");
      assert(states["rules"] === "active", "rules not active");
      assert(states["organize-wizard"] === "active", "organize-wizard not active");
      assert(states["focus-mode"] === "active", "focus-mode not active");
      assert(states["group-notes"] === "active", "group-notes not active");
      assert(states["collection-sync"] === "active", "collection-sync not active");
      assert(states["settings-pane"] === "active", "settings-pane not active");
      assert(states["diagnostics"] === "active", "diagnostics not active");
      return Object.entries(states)
        .map(([id, status]) => `${id}:${status}`)
        .join(" ");
    });

    await step("tabs.open", async () => {
      const before = new Set(tabPort.listTabs(windowId).map((tab) => tab.tabId));
      for (const label of ["A", "B"]) {
        const note = new Zotero.Item("note");
        note.setNote(`<p>Group Tab smoke note ${label}</p>`);
        note.libraryID = Zotero.Libraries.userLibraryID;
        await note.saveTx();
        createdNoteIds.push(note.id);
        await Zotero.Notes.open(note.id, null, {
          title: `Group Tab Smoke ${label}`,
          openInBackground: true,
          allowDuplicate: true,
        });
      }
      const opened = await waitFor(() => {
        const fresh = tabPort
          .listTabs(windowId)
          .filter((tab) => !before.has(tab.tabId) && !tab.pinned);
        return fresh.length >= 2 ? fresh : null;
      }, 6000);
      assert(opened && opened.length >= 2, "note tabs did not open");
      tabA = opened[0]!.tabId;
      tabB = opened[1]!.tabId;
      return `tabs=${opened.map((tab) => tab.tabId).join(",")}`;
    });

    await step("group.create", async () => {
      const result = await deps.execute("group.create", {
        name: "Smoke Group",
        bindActive: false,
      });
      assert(result.ok, `create failed: ${result.error ?? "unknown"}`);
      group = result.value as Group;
      assert(group?.id, "group id missing");
      return `groupId=${group.id}`;
    });

    await step("group.bind", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      for (const tabId of [tabA, tabB]) {
        const result = await deps.execute("group.bindTab", { tabId, groupId: group.id });
        assert(result.ok, `bind failed: ${result.error ?? "unknown"}`);
      }
      const snapshot = groups.getWindowSnapshot(windowId);
      const view = snapshot.groups.find((item) => item.group.id === group!.id);
      assert(view && view.members.length === 2, "group should have 2 members");
      const live = tabPort.listTabs(windowId);
      const indexA = live.findIndex((tab) => tab.tabId === tabA);
      const indexB = live.findIndex((tab) => tab.tabId === tabB);
      assert(indexA > 0 && indexB === indexA + 1, `tabs not contiguous: ${indexA},${indexB}`);
      return `indexA=${indexA} indexB=${indexB}`;
    });

    await step("tabmenu.native", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      const menuApi = (Zotero as any).MenuManager;
      assert(
        menuApi && typeof menuApi.updateMenuPopup === "function",
        "Zotero.MenuManager missing",
      );
      const popupset = doc.querySelector("popupset");
      assert(popupset, "popupset missing");
      const openMenu = (tabId: string): any => {
        const popup = (doc as any).createXULElement("menupopup");
        popupset!.appendChild(popup);
        menuApi.updateMenuPopup(popup, "main/tab", {
          getContext: () => ({ items: [], tabType: "note", tabID: tabId, tabSubType: undefined }),
        });
        popup.dispatchEvent(new (win as any).Event("popupshowing"));
        return popup;
      };
      const byL10n = (root: any, id: string): any =>
        root.querySelector(
          `.zotero-custom-menu-item[data-l10n-id="${id}"], .zotero-custom-menu-item[data-gt-menu-id="${id}"]`,
        );
      const openSubmenu = (addMenu: any): any[] => {
        const subPopup = addMenu.querySelector("menupopup");
        assert(subPopup, "submenu popup missing");
        subPopup.dispatchEvent(new (win as any).Event("popupshowing"));
        return Array.from(subPopup.querySelectorAll(":scope > .zotero-custom-menu-item")) as any[];
      };
      const labelOf = (elem: any) =>
        waitFor(() => elem.getAttribute("label") || elem.textContent || null, 1500);
      const click = (elem: any): void => {
        elem.dispatchEvent(new (win as any).Event("command"));
      };
      const memberCount = (): number =>
        groups.getWindowSnapshot(windowId).groups.find((item) => item.group.id === group!.id)
          ?.members.length ?? 0;

      const details: string[] = [];
      const first = openMenu(tabB!);
      try {
        const addMenu = byL10n(first, "grouptab-menu-add-to-group");
        const newItem = byL10n(first, "grouptab-menu-new-group-from-tab");
        const removeItem = byL10n(first, "grouptab-menu-remove-from-group");
        assert(addMenu && newItem && removeItem, "custom tab menu items missing");
        assert(!addMenu.hidden && !newItem.hidden, "group items hidden for bound note tab");
        assert(!removeItem.hidden, "remove item hidden for bound tab");
        const entries = openSubmenu(addMenu);
        assert(entries.length === 3, `expected new group + separator + group entry, got ${entries.length}`);
        const groupEntry = entries[2];
        assert(groupEntry.disabled !== true, "current group entry should stay clickable");
        const addLabel = await labelOf(addMenu);
        const entryLabel = await labelOf(groupEntry);
        assert(addLabel, "add-to-group label not localized");
        assert(entryLabel, "group entry label not localized");
        details.push(`add="${addLabel}"`, `current="${entryLabel}"`);
        click(removeItem);
        const unbound = await waitFor(() => (memberCount() === 1 ? true : null), 2500);
        assert(unbound, "remove from group did not unbind tab");
      } finally {
        first.remove();
      }

      const second = openMenu(tabB!);
      try {
        const addMenu = byL10n(second, "grouptab-menu-add-to-group");
        const removeItem = byL10n(second, "grouptab-menu-remove-from-group");
        assert(addMenu && removeItem, "custom tab menu items missing on reopen");
        assert(removeItem.hidden === true, "remove item still visible for ungrouped tab");
        const entries = openSubmenu(addMenu);
        assert(entries.length === 3, `expected new group + separator + group entry, got ${entries.length}`);
        const groupEntry = entries[2];
        assert(groupEntry.disabled !== true, "group entry should be enabled for ungrouped tab");
        const entryLabel = await labelOf(groupEntry);
        assert(entryLabel, "group entry label missing after unbind");
        details.push(`entry="${entryLabel}"`);
        click(groupEntry);
        const rebound = await waitFor(() => (memberCount() === 2 ? true : null), 2500);
        assert(rebound, "add to group did not rebind tab");
      } finally {
        second.remove();
      }

      const third = openMenu("zotero-pane");
      try {
        const addMenu = byL10n(third, "grouptab-menu-add-to-group");
        const newItem = byL10n(third, "grouptab-menu-new-group-from-tab");
        const removeItem = byL10n(third, "grouptab-menu-remove-from-group");
        assert(addMenu && newItem && removeItem, "custom items missing for library tab");
        assert(
          addMenu.hidden === true && newItem.hidden === true && removeItem.hidden === true,
          "custom items should be hidden for the library tab",
        );
      } finally {
        third.remove();
      }
      return details.join(" ");
    });

    await step("tabmenu.real_open", async () => {
      assert(group && tabB, "missing group or tabs");
      const tabs = (win as any).Zotero_Tabs;
      assert(tabs && typeof tabs._openMenu === "function", "Zotero_Tabs._openMenu missing");
      const popupset = doc.querySelector("popupset");
      assert(popupset, "popupset missing");
      const before = new Set(Array.from(popupset.children));
      tabs._openMenu(40, 40, tabB);
      const popup = await waitFor(
        () =>
          Array.from(popupset!.children).find(
            (node) => !before.has(node) && node.localName === "menupopup",
          ) ?? null,
        2000,
      );
      assert(popup, "tab context menu did not open");
      try {
        const addMenu = popup!.querySelector(
          '.zotero-custom-menu-item[data-l10n-id="grouptab-menu-add-to-group"], .zotero-custom-menu-item[data-gt-menu-id="grouptab-menu-add-to-group"]',
        ) as any;
        const newItem = popup!.querySelector(
          '.zotero-custom-menu-item[data-l10n-id="grouptab-menu-new-group-from-tab"]',
        ) as any;
        const removeItem = popup!.querySelector(
          '.zotero-custom-menu-item[data-l10n-id="grouptab-menu-remove-from-group"]',
        ) as any;
        assert(addMenu && newItem && removeItem, "custom items missing in real tab menu");
        assert(!addMenu.hidden && !newItem.hidden && !removeItem.hidden, "custom items hidden");
        const label = await waitFor(() => addMenu.getAttribute("label") || null, 1500);
        assert(label, "real tab menu item not localized");
        const subPopup = addMenu.querySelector("menupopup") as any;
        assert(subPopup, "real submenu popup missing");
        assert(
          subPopup.childElementCount >= 3,
          `real submenu not prefilled: ${subPopup.childElementCount}`,
        );
        subPopup.dispatchEvent(new (win as any).Event("popupshowing"));
        const subItems = await waitFor(() => {
          const items = Array.from(subPopup.querySelectorAll(":scope > .zotero-custom-menu-item")) as any[];
          return items.length ? items : null;
        }, 2000);
        assert(subItems && subItems.length >= 3, `real submenu entries=${subItems ? subItems.length : 0}`);
        const newGroupEntry = subItems!.find(
          (item) => item.getAttribute("data-l10n-id") === "grouptab-menu-new-group-short",
        );
        assert(newGroupEntry, "real submenu new-group entry missing");
        newGroupEntry.dispatchEvent(new (win as any).Event("command"));
        const created = await waitFor(() => {
          const snap = groups.getWindowSnapshot(windowId);
          const view = snap.groups.find((item) => item.group.id !== group!.id);
          return view && view.members.some((member) => member.tabId === tabB) ? view : null;
        }, 3000);
        assert(created, "real submenu command did not create a group from the tab");
        assert(
          (await deps.execute("group.delete", { groupId: created!.group.id })).ok,
          "delete real-menu temp group failed",
        );
        assert(
          (await deps.execute("group.bindTab", { tabId: tabB, groupId: group!.id })).ok,
          "rebind after real-menu test failed",
        );
        await delay(150);
        return `label=${label} items=${popup!.querySelectorAll(".zotero-custom-menu-item").length} sub=${subItems!.length} command=ok`;
      } finally {
        try {
          (popup as any).hidePopup();
        } catch {
          popup!.remove();
        }
      }
    });

    await step("ui.render", async () => {
      assert(group, "missing group");
      const chip = await waitFor(
        () => doc.querySelector(`#grouptab-root .gt-chip[data-group-id="${group!.id}"]`),
        2500,
      );
      assert(chip, "group chip not rendered");
      assert(!doc.querySelector("#grouptab-root .gt-band"), "legacy tinted band should not exist");
      const layoutStyle = doc.getElementById("grouptab-overlay-layout");
      assert(
        layoutStyle?.textContent?.includes(`data-id="${tabA}"`) &&
          layoutStyle?.textContent?.includes("background-color"),
        "grouped native tabs are not painted with the group color",
      );
      const nativeTabA = doc.querySelector(`.tabs-wrapper .tab[data-id="${tabA}"]`) as HTMLElement | null;
      assert(nativeTabA, "native tab node missing for color check");
      const tabBg = win.getComputedStyle(nativeTabA!).backgroundColor;
      assert(
        tabBg && tabBg !== "rgba(0, 0, 0, 0)" && tabBg !== "transparent",
        `grouped tab background not colored: ${tabBg}`,
      );
      const card = await waitFor(
        () => doc.querySelector(`#grouptab-panel .gt-group[data-group-id="${group!.id}"]`),
        2000,
      );
      assert(card, "sidebar group card missing");
      const brandImg = doc.querySelector("#grouptab-panel .gt-brand img") as HTMLImageElement | null;
      assert(brandImg, "sidebar brand icon missing");
      assert(
        brandImg!.src.startsWith("data:image/png;base64,") && brandImg!.naturalWidth > 0,
        `sidebar brand icon not rendered: ${brandImg!.src.slice(0, 40)}`,
      );
      assert(
        doc.querySelector(`#grouptab-panel .gt-group[data-group-id="${group!.id}"] .gt-group-reading`),
        "group reading progress missing",
      );
      assert(doc.querySelector("#grouptab-panel .gt-settings-btn"), "sidebar settings button missing");
      assert(doc.querySelector("#grouptab-panel .gt-sel-bar"), "selection bar container missing");
      // Feature surfaces live in the hub dialog instead of the sidebar.
      assert(!doc.querySelector("#grouptab-panel .gt-workspaces"), "workspaces should not be inline in sidebar");
      assert(!doc.querySelector("#grouptab-panel .gt-rules"), "rules should not be inline in sidebar");
      const opened = await deps.execute("ui.openHub", { tabId: "workspaces" });
      assert(opened.ok, `open hub failed: ${opened.error ?? "unknown"}`);
      const hub = await waitFor(() => doc.querySelector("#grouptab-hub .gt-hub"), 2000);
      assert(hub, "hub dialog not rendered");
      const hubBrand = hub!.querySelector(".gt-hub-brand-icon") as HTMLImageElement | null;
      assert(hubBrand, "hub brand icon missing");
      assert(
        hubBrand!.src.startsWith("data:image/png;base64,") && hubBrand!.naturalWidth > 0,
        `hub brand icon not rendered: ${hubBrand!.src.slice(0, 40)}`,
      );
      const wsPanel = hub!.querySelector(".gt-workspaces") as HTMLDetailsElement | null;
      assert(wsPanel, "workspaces panel missing in hub");
      assert(wsPanel!.open === true, "hub panel details not expanded");
      assert((wsPanel!.textContent ?? "").trim().length > 0, "hub panel content empty");
      const navTabs = Array.from(hub!.querySelectorAll(".gt-hub-tab")).map((node) =>
        node.getAttribute("data-hub-tab") ?? "",
      );
      for (const id of [
        "workspaces",
        "reading-queue",
        "rules",
        "organize-wizard",
        "recovery-center",
        "diagnostics",
        "batch-open",
        "duplicate-tabs",
        "focus-mode",
        "group-archive",
        "workspace-sync",
        "help-onboarding",
      ]) {
        assert(navTabs.some((tab) => tab.startsWith(id)), `hub tab missing: ${id}`);
      }
      const archiveTab = hub!.querySelector(
        '.gt-hub-tab[data-hub-tab^="group-archive"]',
      ) as HTMLElement | null;
      assert(archiveTab, "archive hub tab missing");
      archiveTab!.click();
      await delay(100);
      assert(hub!.querySelector(".gt-archive"), "archive panel missing after switching hub tab");
      assert(hub!.querySelector(".gt-archive-search"), "archive search missing");
      const guideTab = hub!.querySelector(
        '.gt-hub-tab[data-hub-tab^="help-onboarding"]',
      ) as HTMLElement | null;
      assert(guideTab, "guide hub tab missing");
      guideTab!.click();
      await delay(100);
      assert(hub!.querySelector(".gt-guide"), "guide panel missing after switching hub tab");
      const readingTab = hub!.querySelector(
        '.gt-hub-tab[data-hub-tab^="reading-queue"]',
      ) as HTMLElement | null;
      assert(readingTab, "reading hub tab missing");
      readingTab!.click();
      await delay(100);
      assert(hub!.querySelector(".gt-reading"), "reading panel missing after switching hub tab");
      const closeBtn = hub!.querySelector(".gt-hub-close") as HTMLElement | null;
      assert(closeBtn, "hub close button missing");
      closeBtn!.click();
      const closed = await waitFor(() => (!doc.querySelector("#grouptab-hub") ? true : null), 2000);
      assert(closed, "hub dialog did not close");
      const liveChip = await waitFor(
        () => doc.querySelector(`#grouptab-root .gt-chip[data-group-id="${group!.id}"]`),
        2000,
      );
      assert(liveChip, "group chip disappeared after closing hub");
      const container = doc.getElementById("tab-bar-container")?.getBoundingClientRect();
      const chipRect = liveChip!.getBoundingClientRect();
      assert(container, "tab-bar-container missing");
      assert(
        chipRect.width > 20 && chipRect.left >= container!.left - 4,
        `chip out of tab bar: chip=${Math.round(chipRect.left)},${Math.round(chipRect.width)} container=${Math.round(container!.left)},${Math.round(container!.width)}`,
      );
      return `chip=${Math.round(chipRect.left)},${Math.round(chipRect.width)} hubTabs=${navTabs.length}`;
    });

    await step("settings.pane", async () => {
      const panes = (Zotero as any).PreferencePanes?.pluginPanes ?? [];
      const pane = panes.find((item: any) => item.id === "group-tab-prefs");
      assert(pane, "preference pane not registered");
      const bridge = (Zotero as any).GroupTab?.preferences;
      assert(bridge && typeof bridge.getModel === "function", "preferences bridge missing");
      const model = bridge.getModel();
      const general = model.sections.find((section: any) => section.id === "general");
      assert(
        general?.fields?.some((field: any) => field.key === "previewEnabled" && field.value === true),
        "preview field missing in settings model",
      );
      assert(
        general?.fields?.some(
          (field: any) => field.key === "previewLargeKey" && field.value === "Tab",
        ),
        "large-preview shortcut field missing in settings model",
      );
      const modules = model.sections.find((section: any) => section.id === "modules");
      assert((modules?.features?.length ?? 0) >= 19, `module count ${modules?.features?.length}`);
      assert(
        modules.features.some(
          (feature: any) =>
            feature.id === "group-collapse" &&
            feature.settings.some((setting: any) => setting.key === "mode"),
        ),
        "collapse mode setting missing from module model",
      );
      assert(bridge.setGeneral("previewEnabled", false) === true, "setGeneral preview failed");
      assert(stateStore.peek().core.ui.previewEnabled === false, "preview pref not applied");
      assert(bridge.setGeneral("previewEnabled", true) === true, "restore preview failed");
      const details: string[] = [`pane=${pane.id}`, `modules=${modules.features.length}`];
      const openPrefs = (Zotero as any).Utilities?.Internal?.openPreferences;
      assert(typeof openPrefs === "function", "openPreferences missing");
      const prefWin = openPrefs();
      assert(prefWin, "openPreferences did not return a window");
      try {
        const navItem = await waitFor(() => {
          try {
            return (
              prefWin.document?.querySelector?.('richlistitem[value="group-tab-prefs"]') ?? null
            );
          } catch {
            return null;
          }
        }, 6000) as any;
        assert(navItem, "Group Tab nav item missing");
        const navImage = navItem.querySelector("image") as any;
        const navImageSrc = String(navImage?.getAttribute?.("src") ?? "");
        assert(
          navImageSrc.startsWith("data:image/png;base64,"),
          `settings nav icon not embedded: ${navImageSrc.slice(0, 48)}`,
        );
        details.push(`navIcon=embedded`);
        const otherItem = Array.from(
          prefWin.document.querySelectorAll("richlistitem"),
        ).find(
          (item: any) =>
            item.value &&
            item.value !== "group-tab-prefs" &&
            !String(item.value).startsWith("zotero-") &&
            String(item.value) !== "zotero-prefpane-general",
        ) as any;
        if (otherItem) {
          otherItem.click();
          await delay(900);
          details.push(`other=${otherItem.value}`);
        }
        navItem.click();
        const root = await waitFor(() => {
          try {
            return prefWin.document?.querySelector?.(".gt-settings-root .gt-settings-section") ?? null;
          } catch {
            return null;
          }
        }, 7000);
        assert(root, "settings pane content not rendered after clicking nav item");
        const sections = prefWin.document.querySelectorAll(
          ".gt-settings-root .gt-settings-section",
        ).length;
        assert(sections >= 4, `settings pane sections=${sections}`);
        const switches = prefWin.document.querySelectorAll(
          ".gt-settings-root .gt-settings-switch input",
        ).length;
        assert(switches >= 10, `settings pane switches=${switches}`);
        const selects = prefWin.document.querySelectorAll(
          ".gt-settings-root .gt-settings-select",
        ).length;
        assert(selects >= 2, `settings pane selects=${selects}`);
        details.push(`sections=${sections}`, `switches=${switches}`, `selects=${selects}`);
      } finally {
        try {
          prefWin.close();
        } catch {
          // Ignore close failures.
        }
      }
      return details.join(" ");
    });

    await step("ui.preview", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      // Select the tab so its note/reader content is loaded and can be captured.
      assert((await deps.execute("tab.select", { tabId: tabA })).ok, "select tabA failed");
      await waitFor(
        () => doc.getElementById(tabA!)?.querySelector("iframe, browser") ? true : null,
        4000,
      );
      const row = await waitFor(
        () => doc.querySelector(`#grouptab-panel .gt-tab-item[data-tab-id="${tabA}"]`),
        2500,
      );
      assert(row, "sidebar row missing for preview");
      row!.dispatchEvent(new (win as any).MouseEvent("mouseover", { bubbles: true }));
      const titleNode = await waitFor(
        () => doc.querySelector("#grouptab-tab-preview .gt-preview-title"),
        2500,
      );
      assert(titleNode, "preview card not shown");
      assert(
        doc.querySelectorAll(".gt-tab-preview").length === 1,
        "only the hovered tab may have a preview card",
      );
      const previewTitle = titleNode!.textContent ?? "";
      assert(previewTitle.length > 0, "preview title empty");
      const titleStyle = win.getComputedStyle(titleNode as HTMLElement);
      assert(
        !titleStyle.webkitLineClamp || titleStyle.webkitLineClamp === "none",
        `preview title still clamped: ${titleStyle.webkitLineClamp}`,
      );
      const thumb = await waitFor(
        () => {
          const canvas = doc.querySelector(
            "#grouptab-tab-preview .gt-preview-thumb-canvas",
          ) as HTMLCanvasElement | null;
          return canvas && !canvas.hidden && canvas.width > 0 && canvas.height > 0
            ? canvas
            : null;
        },
        5000,
      );
      assert(thumb, "live thumbnail not captured for loaded tab");
      assert(canvasHasInk(thumb!), "live thumbnail canvas is blank");
      const thumbSize = `${thumb!.width}x${thumb!.height}`;
      (doc.getElementById("tab-bar-container") ?? doc.documentElement).dispatchEvent(
        new (win as any).MouseEvent("mouseout", { bubbles: true, relatedTarget: doc.getElementById("zotero-pane") ?? doc.documentElement }),
      );
      const hidden = await waitFor(() => (!doc.querySelector("#grouptab-tab-preview") ? true : null), 2500);
      assert(hidden, "preview card did not hide");
      assert(
        thumb!.width === 0 && thumb!.height === 0,
        "preview thumbnail bitmap was not cleared after the pointer left",
      );

      // Native tab hover: preview shows and Zotero's own title tooltip is suppressed.
      const nativeTab = await waitFor(
        () => doc.querySelector(`.tabs-wrapper .tab[data-id="${tabA}"]`),
        2500,
      ) as HTMLElement | null;
      assert(nativeTab, "native tab missing for preview");
      const nativeTitle = nativeTab!.querySelector(".tab-name") as HTMLElement | null;
      assert(nativeTitle, "native tab title missing");
      nativeTitle!.dispatchEvent(new (win as any).MouseEvent("mouseover", { bubbles: true }));
      const nativePreview = await waitFor(
        () => doc.querySelector("#grouptab-tab-preview .gt-preview-title"),
        2500,
      );
      assert(nativePreview, "preview card not shown for native tab");
      assert(
        nativeTitle!.getAttribute("title") === null,
        "native tab title attribute was not suppressed (duplicate tooltip)",
      );
      (doc.getElementById("tab-bar-container") ?? doc.documentElement).dispatchEvent(
        new (win as any).MouseEvent("mouseout", { bubbles: true, relatedTarget: doc.getElementById("zotero-pane") ?? doc.documentElement }),
      );
      await waitFor(() => (!doc.querySelector("#grouptab-tab-preview") ? true : null), 2500);
      assert(
        Boolean(nativeTitle!.getAttribute("title")),
        "native tab title was not restored after preview",
      );

      // Disabled preview never shows the card.
      assert((await deps.execute("ui.setPreviewEnabled", { enabled: false })).ok, "disable preview failed");
      row!.dispatchEvent(new (win as any).MouseEvent("mouseover", { bubbles: true }));
      await delay(420);
      assert(!doc.querySelector("#grouptab-tab-preview"), "preview shown while disabled");
      assert((await deps.execute("ui.setPreviewEnabled", { enabled: true })).ok, "enable preview failed");
      return `title="${previewTitle.slice(0, 36)}" thumb=${thumbSize}`;
    });

    await step("ui.preview.reader", async () => {
      const pdfPath = PathUtils.join(deps.baseDir, "smoke-preview.pdf");
      const parent = new Zotero.Item("journalArticle");
      parent.setField("title", "Group Tab Smoke PDF");
      parent.libraryID = Zotero.Libraries.userLibraryID;
      await parent.saveTx();
      createdNoteIds.push(parent.id);
      let attachmentID: number | undefined;
      let readerTabId: string | undefined;
      try {
        const text = "BT /F1 18 Tf 30 300 Td (Group Tab Smoke PDF) Tj ET";
        const objects = [
          "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
          "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
          "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
          `4 0 obj\n<< /Length ${text.length} >>\nstream\n${text}\nendstream\nendobj\n`,
          "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        ];
        let pdf = "%PDF-1.4\n";
        const offsets: number[] = [];
        for (const obj of objects) {
          offsets.push(pdf.length);
          pdf += obj;
        }
        const xref = pdf.length;
        pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
        for (const offset of offsets) {
          pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
        }
        pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
        await IOUtils.writeUTF8(pdfPath, pdf);
        const attachment = await (Zotero as any).Attachments.importFromFile({
          file: pdfPath,
          parentItemID: parent.id,
          libraryID: Zotero.Libraries.userLibraryID,
        });
        attachmentID = attachment.id;
        const before = new Set(tabPort.listTabs(windowId).map((tab) => tab.tabId));
        await Zotero.Reader.open(attachment.id, null, {
          title: "Group Tab Smoke PDF",
          openInBackground: true,
          allowDuplicate: true,
        });
        const readerTab = await waitFor(
          () =>
            tabPort
              .listTabs(windowId)
              .find((tab) => !before.has(tab.tabId) && tab.kind === "reader") ?? null,
          5000,
        );
        assert(readerTab, "reader tab did not open");
        readerTabId = readerTab!.tabId;
        await deps.execute("tab.select", { tabId: readerTabId });
        const browserNode = await waitFor(
          () => doc.getElementById(readerTabId!)?.querySelector("browser") ?? null,
          6000,
        );
        assert(browserNode, "reader browser element missing");
        await delay(1400);
        const nativeTab = await waitFor(
          () => doc.querySelector(`.tabs-wrapper .tab[data-id="${readerTabId}"]`),
          2500,
        ) as HTMLElement | null;
        assert(nativeTab, "reader native tab missing");
        nativeTab!.dispatchEvent(new (win as any).MouseEvent("mouseover", { bubbles: true }));
        const thumb = await waitFor(
          () => {
            const canvas = doc.querySelector(
              "#grouptab-tab-preview .gt-preview-thumb-canvas",
            ) as HTMLCanvasElement | null;
            return canvas && !canvas.hidden && canvas.width > 0 && canvas.height > 0
              ? canvas
              : null;
          },
          6000,
        );
        assert(thumb, "live thumbnail not captured for reader tab");
        assert(canvasHasInk(thumb!), "reader live thumbnail canvas is blank");
        const size = `${thumb!.width}x${thumb!.height}`;
        (doc.getElementById("tab-bar-container") ?? doc.documentElement).dispatchEvent(
          new (win as any).MouseEvent("mouseout", { bubbles: true, relatedTarget: doc.getElementById("zotero-pane") ?? doc.documentElement }),
        );
        const firstReaderHidden = await waitFor(
          () => (!doc.querySelector("#grouptab-tab-preview") ? true : null),
          2500,
        );
        assert(firstReaderHidden, "reader preview did not hide after the pointer left");
        await delay(80);
        // Background tabs are the normal hover case: the pointer is over a
        // tab the user has NOT selected. Verify the live preview still renders.
        assert(tabA, "missing note tab for background preview test");
        await deps.execute("tab.select", { tabId: tabA });
        await delay(350);
        nativeTab!.dispatchEvent(
          new (win as any).MouseEvent("mouseover", { bubbles: true }),
        );
        const backgroundThumb = await waitFor(
          () => {
            const canvas = doc.querySelector(
              "#grouptab-tab-preview .gt-preview-thumb-canvas",
            ) as HTMLCanvasElement | null;
            return canvas && !canvas.hidden && canvas.width > 0 && canvas.height > 0
              ? canvas
              : null;
          },
          5000,
        );
        assert(backgroundThumb, "preview unavailable for a background tab");
        assert(canvasHasInk(backgroundThumb!), "background tab thumbnail canvas is blank");

        // Held large preview: while the small preview is visible, holding the
        // configured shortcut inside the reader frame opens a high-resolution
        // snapshot. Releasing returns to the small preview and clears the large
        // canvas bitmap.
        const readerWindow = ((browserNode as any).contentWindow ??
          (browserNode as any).contentDocument?.defaultView) as Window | null;
        assert(readerWindow, "reader contentWindow missing for large preview key test");
        let readerDoc: Document | null = null;
        try {
          readerDoc = readerWindow!.document;
        } catch {
          readerDoc = null;
        }
        const keyTarget: any = (readerDoc?.body ?? readerDoc ?? readerWindow ?? win) as any;
        const makeKey = (type: string, key: string, code: string) => {
          const Ctor = (readerWindow as any)?.KeyboardEvent ?? (win as any).KeyboardEvent;
          return new Ctor(type, { key, code, bubbles: true, cancelable: true });
        };
        keyTarget.dispatchEvent(makeKey("keydown", "Tab", "Tab"));
        const largeCanvas = await waitFor(() => {
          const canvas = doc.querySelector(
            "#grouptab-tab-preview-large .gt-preview-large-canvas",
          ) as HTMLCanvasElement | null;
          return canvas && !canvas.hidden && canvas.width > 0 && canvas.height > 0
            ? canvas
            : null;
        }, 8000);
        assert(largeCanvas, "large preview did not appear while Tab was held");
        assert(canvasHasInk(largeCanvas!), "large preview canvas is blank");
        assert(
          largeCanvas!.width > backgroundThumb!.width * 1.5,
          `large preview is not higher resolution: ${largeCanvas!.width} vs ${backgroundThumb!.width}`,
        );
        assert(
          doc.querySelector("#grouptab-tab-preview"),
          "small preview card disappeared while the large preview was held",
        );
        keyTarget.dispatchEvent(makeKey("keyup", "Tab", "Tab"));
        const largeClosed = await waitFor(
          () => (!doc.querySelector("#grouptab-tab-preview-large") ? true : null),
          2500,
        );
        assert(largeClosed, "large preview did not close when Tab was released");
        assert(
          largeCanvas!.width === 0 && largeCanvas!.height === 0,
          "large preview canvas bitmap was not cleared on release",
        );
        assert(
          doc.querySelector("#grouptab-tab-preview"),
          "small preview missing after the large preview closed",
        );

        // The shortcut is configurable: Tab alone must not open the large
        // preview while Tab+A is configured, and completing the chord does.
        assert(
          (await deps.execute("ui.setPreviewLargeKey", { key: "Tab+A" })).ok,
          "set large-preview shortcut failed",
        );
        keyTarget.dispatchEvent(makeKey("keydown", "Tab", "Tab"));
        await delay(350);
        assert(
          !doc.querySelector("#grouptab-tab-preview-large"),
          "large preview opened on a partial Tab+A chord",
        );
        keyTarget.dispatchEvent(makeKey("keydown", "a", "KeyA"));
        const comboCanvas = await waitFor(() => {
          const canvas = doc.querySelector(
            "#grouptab-tab-preview-large .gt-preview-large-canvas",
          ) as HTMLCanvasElement | null;
          return canvas && !canvas.hidden && canvas.width > 0 ? canvas : null;
        }, 8000);
        assert(comboCanvas, "large preview did not open for the Tab+A chord");
        keyTarget.dispatchEvent(makeKey("keyup", "Tab", "Tab"));
        const comboClosed = await waitFor(
          () => (!doc.querySelector("#grouptab-tab-preview-large") ? true : null),
          2500,
        );
        assert(comboClosed, "large preview did not close when one chord key was released");
        assert(
          comboCanvas!.width === 0 && comboCanvas!.height === 0,
          "chord large preview canvas bitmap was not cleared on release",
        );
        keyTarget.dispatchEvent(makeKey("keyup", "a", "KeyA"));
        assert(
          (await deps.execute("ui.setPreviewLargeKey", { key: "Tab" })).ok,
          "restore large-preview shortcut failed",
        );

        (doc.getElementById("tab-bar-container") ?? doc.documentElement).dispatchEvent(
          new (win as any).MouseEvent("mouseout", { bubbles: true, relatedTarget: doc.getElementById("zotero-pane") ?? doc.documentElement }),
        );
        const backgroundHidden = await waitFor(
          () => (!doc.querySelector("#grouptab-tab-preview") ? true : null),
          2500,
        );
        assert(backgroundHidden, "background preview did not hide after the pointer left");
        // Zotero 10 lazily unloads older reader tabs ("reader-unloaded") and
        // their tab-content has no frame until selected. Verify the preview
        // wakes just the hovered tab in the background and captures it without
        // changing the selected tab.
        const Tabs = (win as any).Zotero_Tabs;
        assert(Tabs && typeof Tabs.unload === "function", "Zotero_Tabs.unload missing");
        assert(!Tabs.canUnload || Tabs.canUnload(readerTabId), "reader tab cannot be unloaded");
        Tabs.unload(readerTabId);
        await delay(500);
        const unloadedTab = tabPort.listTabs(windowId).find((tab) => tab.tabId === readerTabId);
        assert(
          unloadedTab && String(unloadedTab.rawType ?? "").endsWith("-unloaded"),
          `reader tab did not become unloaded: ${unloadedTab?.rawType}`,
        );
        const unloadedNative = await waitFor(
          () =>
            doc.querySelector(
              `.tabs-wrapper .tab[data-id="${readerTabId}"]`,
            ) as HTMLElement | null,
          2500,
        );
        assert(unloadedNative, "unloaded reader native tab missing");
        assert(tabPort.getSelectedTabId(windowId) === tabA, "background setup changed the selected tab");
        unloadedNative!.dispatchEvent(
          new (win as any).MouseEvent("mouseover", { bubbles: true }),
        );
        const wokenThumb = await waitFor(
          () => {
            const canvas = doc.querySelector(
              "#grouptab-tab-preview .gt-preview-thumb-canvas",
            ) as HTMLCanvasElement | null;
            return canvas && !canvas.hidden && canvas.width > 0 && canvas.height > 0
              ? canvas
              : null;
          },
          9000,
        );
        assert(wokenThumb, "preview unavailable for an unloaded background tab");
        assert(canvasHasInk(wokenThumb!), "unloaded tab thumbnail canvas is blank");
        assert(
          tabPort.getSelectedTabId(windowId) === tabA,
          "waking a tab for preview changed the selected tab",
        );
        // Regression for the flicker loop: loading a reader re-renders the
        // native tab, producing a mouseout with no related target while the
        // pointer stays on the tab. The preview must be adopted, not
        // hidden and re-created.
        const currentNative = await waitFor(
          () =>
            doc.querySelector(
              `.tabs-wrapper .tab[data-id="${readerTabId}"]`,
            ) as HTMLElement | null,
          2500,
        );
        assert(currentNative, "reader native tab missing after wake");
        const rect = currentNative!.getBoundingClientRect();
        doc.dispatchEvent(
          new (win as any).MouseEvent("mousemove", {
            bubbles: true,
            clientX: Math.round(rect.left + rect.width / 2),
            clientY: Math.round(rect.top + rect.height / 2),
          }),
        );
        const cardBefore = doc.querySelector("#grouptab-tab-preview");
        assert(cardBefore, "preview card missing before re-render test");
        let removedCards = 0;
        const observer = new (win as any).MutationObserver((records: any[]) => {
          for (const record of records) {
            for (const node of Array.from(record.removedNodes ?? [])) {
              if ((node as Element)?.id === "grouptab-tab-preview") {
                removedCards += 1;
              }
            }
          }
        });
        observer.observe(doc.documentElement, { childList: true, subtree: true });
        currentNative!.dispatchEvent(
          new (win as any).MouseEvent("mouseout", { bubbles: true, relatedTarget: null }),
        );
        await delay(40);
        // Zotero 9 / 10 may replace the tab node at slightly different times
        // after a reader load; a real mouseover lands on whichever node is
        // current. Dispatch on the fresh node and verify the same card survives.
        const freshNative = await waitFor(
          () =>
            doc.querySelector(
              `.tabs-wrapper .tab[data-id="${readerTabId}"]`,
            ) as HTMLElement | null,
          1500,
        );
        assert(freshNative, "reader native tab missing after re-render");
        freshNative!.dispatchEvent(
          new (win as any).MouseEvent("mouseover", { bubbles: true }),
        );
        await delay(450);
        observer.disconnect();
        assert(removedCards === 0, "preview flickered when the hovered tab DOM was re-rendered");
        assert(
          doc.querySelector("#grouptab-tab-preview") === cardBefore,
          "preview card was replaced after a re-render mouseout",
        );
        assert(
          doc.querySelector("#grouptab-tab-preview .gt-preview-thumb-canvas"),
          "preview thumbnail lost after re-render adoption",
        );
        // Normal leave: hide after the grace period, but keep the woken tab
        // loaded. Unloading it would rebuild the tab DOM and restart the loop.
        // Dispatch the leave on the document so it is delivered even if
        // Zotero swaps the tab node at this instant. The handler's anchor is
        // the current hovered tab, exactly as in a real mouseout.
        (doc.getElementById("tab-bar-container") ?? doc.documentElement).dispatchEvent(
          new (win as any).MouseEvent("mouseout", { bubbles: true, relatedTarget: doc.getElementById("zotero-pane") ?? doc.documentElement }),
        );
        const hiddenCard = await waitFor(
          () => (!doc.querySelector("#grouptab-tab-preview") ? true : null),
          2500,
        );
        assert(hiddenCard, "preview did not hide after the pointer left");
        await delay(200);
        const stillLoaded = tabPort.listTabs(windowId).find((tab) => tab.tabId === readerTabId);
        assert(
          stillLoaded && !String(stillLoaded.rawType ?? "").endsWith("-unloaded"),
          `preview-woken tab was unloaded after leave (flicker loop): ${stillLoaded?.rawType}`,
        );
        return `readerThumb=${size} unloadedPreview=wake+adopt+stayLoaded large=Tab+chord`;
      } finally {
        if (readerTabId && tabPort.listTabs(windowId).some((tab) => tab.tabId === readerTabId)) {
          await deps.execute("tab.close", { tabId: readerTabId });
        }
        await delay(200);
        for (const id of [attachmentID, parent.id]) {
          if (typeof id !== "number") {
            continue;
          }
          try {
            const item = Zotero.Items.get(id);
            if (item) {
              await item.eraseTx();
            }
          } catch {
            // Best-effort cleanup.
          }
        }
        try {
          await IOUtils.remove(pdfPath, { ignoreAbsent: true });
        } catch {
          // Ignore.
        }
      }
    });

    await step("ui.group_menu", async () => {
      assert(group, "missing group");
      const more = await waitFor(
        () => doc.querySelector(`#grouptab-panel .gt-group[data-group-id="${group!.id}"] .gt-group-more`),
        2000,
      ) as HTMLElement | null;
      assert(more, "group more button missing");
      more!.click();
      const menu = await waitFor(() => doc.querySelector("#grouptab-context-menu"), 1500);
      assert(menu, "group context menu did not open");
      const ids = Array.from(menu!.querySelectorAll(".gt-menu-item")).map(
        (node) => node.getAttribute("data-menu-id") ?? "",
      );
      for (const expected of [
          "groups-core.menu.focus",
          "groups-core.menu.rename",
          "group-archive.menu.archive",
          "group-lock.menu.lock",
        "groups-core.menu.close",
        "groups-core.menu.delete",
      ]) {
        assert(ids.includes(expected), `group menu missing ${expected}: ${ids.join(",")}`);
      }
      assert(ids.some((id) => id.startsWith("group-sort.menu.")), "group menu missing sort entries");
      assert(ids.some((id) => id.startsWith("group-notes.menu.")), "group menu missing note entries");
      assert(
        ids.some((id) => id.startsWith("collection-sync.menu.")),
        "group menu missing collection entries",
      );
      doc.dispatchEvent(new (win as any).KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await waitFor(() => (!doc.querySelector("#grouptab-context-menu") ? true : null), 1500);
      return `items=${ids.length}`;
    });

    await step("ui.group_menu_click", async () => {
      assert(group, "missing group");
      const more = await waitFor(
        () =>
          doc.querySelector(
            `#grouptab-panel .gt-group[data-group-id="${group!.id}"] .gt-group-more`,
          ),
        2000,
      ) as HTMLElement | null;
      assert(more, "group more button missing");
      more!.click();
      const menu = await waitFor(() => doc.querySelector("#grouptab-context-menu"), 1500);
      assert(menu, "group context menu did not open");
      const item = menu!.querySelector(
        '[data-menu-id="group-lock.menu.lock"]',
      ) as HTMLElement | null;
      assert(item, "lock item missing from group context menu");
      // Real clicks send mousedown before click; the outside-click handler must
      // not treat the menu's own children as outside targets.
      item!.dispatchEvent(
        new (win as any).MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
        }),
      );
      await delay(40);
      assert(
        menu!.isConnected,
        "context menu closed on an inside mousedown before its item could run",
      );
      item!.dispatchEvent(
        new (win as any).MouseEvent("mouseup", {
          bubbles: true,
          cancelable: true,
          button: 0,
        }),
      );
      item!.click();
      const locked = await waitFor(
        () => (stateStore.peek().core.groups[group!.id]?.locked ? true : null),
        2500,
      );
      assert(locked, "context menu item click did not execute its command");
      assert(
        !doc.querySelector("#grouptab-context-menu"),
        "context menu did not close after choosing an item",
      );
      assert(
        (await deps.execute("group.unlock", { groupId: group.id })).ok,
        "unlock after context menu click test failed",
      );
      return "menuItemExecuted=lock+unlock";
    });

    await step("ui.group_rename_prompt", async () => {
      assert(group, "missing group");
      const more = await waitFor(
        () =>
          doc.querySelector(
            `#grouptab-panel .gt-group[data-group-id="${group!.id}"] .gt-group-more`,
          ),
        2000,
      ) as HTMLElement | null;
      assert(more, "group more button missing");
      more!.click();
      const menu = await waitFor(() => doc.querySelector("#grouptab-context-menu"), 1500);
      assert(menu, "group context menu did not open");
      const rename = menu!.querySelector(
        '[data-menu-id="groups-core.menu.rename"]',
      ) as HTMLElement | null;
      assert(rename, "rename menu item missing");
      rename!.click();
      const input = await waitFor(
        () => doc.querySelector(".gt-modal-input") as HTMLInputElement | null,
        2000,
      );
      assert(input, "rename prompt did not open");
      assert(input!.value === group.name, `rename prompt initial value mismatch: ${input!.value}`);
      input!.value = "Smoke Group Renamed";
      const confirm = doc.querySelector(
        '.gt-modal-backdrop[data-gt-modal="text"] .gt-btn.gt-primary',
      ) as HTMLElement | null;
      assert(confirm, "rename prompt save button missing");
      confirm!.click();
      const renamed = await waitFor(
        () =>
          stateStore.peek().core.groups[group!.id]?.name === "Smoke Group Renamed" ? true : null,
        2500,
      );
      assert(renamed, "rename prompt did not rename the group");
      assert(!doc.querySelector(".gt-modal-input"), "rename prompt did not close");
      assert(
        !doc.querySelector("#grouptab-context-menu"),
        "context menu still open after rename",
      );
      const restore = await deps.execute("group.rename", {
        groupId: group.id,
        name: "Smoke Group",
      });
      assert(restore.ok, "restoring smoke group name failed");
      return "renamed+restored";
    });

    await step("tabs.multiselect", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      const nodeA = await waitFor(
        () => doc.querySelector(`.tabs-wrapper .tab[data-id="${tabA}"]`),
        2500,
      );
      const nodeB = await waitFor(
        () => doc.querySelector(`.tabs-wrapper .tab[data-id="${tabB}"]`),
        2500,
      );
      assert(nodeA && nodeB, "native tab nodes missing");
      const fire = (node: Element, type: string, init: Record<string, unknown>) => {
        const event = new (win as any).MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          ...init,
        });
        node.dispatchEvent(event);
        return event;
      };
      fire(nodeA!, "mousedown", {});
      fire(nodeA!, "click", {});
      await delay(120);
      assert(selection.get(windowId).length === 0, "plain click should clear selection");
      fire(nodeB!, "mousedown", { shiftKey: true });
      const selected = await waitFor(
        () => (selection.get(windowId).length === 2 ? selection.get(windowId) : null),
        1500,
      );
      assert(
        selected && selected.includes(tabA!) && selected.includes(tabB!),
        `shift select failed: ${JSON.stringify(selected)}`,
      );
      const highlighted = await waitFor(
        () => (doc.querySelectorAll(".tabs-wrapper .tab.gt-tab-multiselected").length >= 2 ? true : null),
        1500,
      );
      assert(highlighted, "native tab highlight missing");
      const bar = await waitFor(() => {
        const node = doc.querySelector("#grouptab-panel .gt-sel-bar") as HTMLElement | null;
        return node && !node.hidden ? node : null;
      }, 1500);
      assert(bar, "selection bar not visible");
      assert(
        (bar!.querySelector(".gt-sel-count")?.textContent ?? "").includes("2"),
        "selection count wrong",
      );
      fire(nodeA!, "mousedown", { ctrlKey: true });
      const toggled = await waitFor(
        () => (selection.get(windowId).length === 1 ? true : null),
        1200,
      );
      assert(toggled, "ctrl toggle off failed");
      fire(nodeA!, "mousedown", { ctrlKey: true });
      await waitFor(() => (selection.get(windowId).length === 2 ? true : null), 1200);
      await waitFor(() => {
        const node = doc.querySelector("#grouptab-panel .gt-sel-bar") as HTMLElement | null;
        return node && !node.hidden && (node.querySelector(".gt-sel-count")?.textContent ?? "").includes("2")
          ? true
          : null;
      }, 1200);
      const newBtn = doc.querySelector("#grouptab-panel .gt-sel-new") as HTMLElement | null;
      assert(newBtn, "selection new-group button missing");
      newBtn!.click();
      const newGroupView = await waitFor(() => {
        const snap = groups.getWindowSnapshot(windowId);
        const view = snap.groups.find((item) => item.group.id !== group!.id);
        return view && view.members.length === 2 ? view : null;
      }, 2500);
      assert(newGroupView, "new group from selection not created");
      const cleared = await waitFor(
        () => (selection.get(windowId).length === 0 ? true : null),
        1200,
      );
      assert(cleared, "selection not cleared after new group");
      assert(
        (await deps.execute("group.delete", { groupId: newGroupView!.group.id })).ok,
        "delete temp group failed",
      );
      await delay(200);
      const nodeA2 = doc.querySelector(`.tabs-wrapper .tab[data-id="${tabA}"]`);
      const nodeB2 = doc.querySelector(`.tabs-wrapper .tab[data-id="${tabB}"]`);
      assert(nodeA2 && nodeB2, "tab nodes missing after temp group delete");
      fire(nodeA2!, "mousedown", {});
      fire(nodeA2!, "click", {});
      await delay(80);
      fire(nodeB2!, "mousedown", { shiftKey: true });
      await waitFor(() => (selection.get(windowId).length === 2 ? true : null), 1200);
      await waitFor(() => {
        const node = doc.querySelector("#grouptab-panel .gt-sel-bar") as HTMLElement | null;
        return node && !node.hidden && (node.querySelector(".gt-sel-count")?.textContent ?? "").includes("2")
          ? true
          : null;
      }, 1200);
      await waitFor(() => {
        const node = doc.querySelector("#grouptab-panel .gt-sel-bar") as HTMLElement | null;
        return node && !node.hidden && (node.querySelector(".gt-sel-count")?.textContent ?? "").includes("2")
          ? true
          : null;
      }, 1200);
      const addBtn = doc.querySelector("#grouptab-panel .gt-sel-add") as HTMLElement | null;
      assert(addBtn, "selection add button missing");
      addBtn!.click();
      const entry = await waitFor(
        () =>
          doc.querySelector(
            `#grouptab-panel .gt-sel-popover .gt-sel-group[data-group-id="${group!.id}"]`,
          ),
        1500,
      );
      assert(entry, "add-to-group popover entry missing");
      assert(!(entry as HTMLButtonElement).disabled, "add-to-group entry disabled");
      (entry as HTMLElement).click();
      const rebound = await waitFor(() => {
        const view = groups
          .getWindowSnapshot(windowId)
          .groups.find((item) => item.group.id === group!.id);
        return view && view.members.length === 2 ? view : null;
      }, 2500);
      assert(rebound, "add-to-group did not bind selected tabs");
      assert(selection.get(windowId).length === 0, "selection not cleared after add");
      return `selected=2 toggle=ok newGroup=${newGroupView!.group.name} rebound=2`;
    });

    await step("collapse.chip_single_click", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      const chip = await waitFor(
        () => doc.querySelector(`#grouptab-root .gt-chip[data-group-id="${group!.id}"]`),
        2500,
      ) as HTMLElement | null;
      assert(chip, "group chip missing");
      assert(chip!.querySelector(".gt-chip-chevron"), "chip chevron missing");
      chip!.click();
      const collapsed = await waitFor(
        () =>
          collapse?.isNativeCollapsed(group!.id) &&
          doc.getElementById(`grouptab-visibility-${windowId}`)?.textContent?.includes(`data-id="${tabB}"`)
            ? true
            : null,
        2500,
      );
      assert(collapsed, "single click on group chip did not collapse the group");
      const collapsedChip = await waitFor(
        () => doc.querySelector(`#grouptab-root .gt-chip.gt-chip-collapsed`),
        2000,
      ) as HTMLElement | null;
      assert(collapsedChip, "collapsed chip state missing after single click");
      collapsedChip!.click();
      const expanded = await waitFor(
        () => (!collapse?.isNativeCollapsed(group!.id) ? true : null),
        2500,
      );
      assert(expanded, "second single click on group chip did not expand the group");

      // Sidebar group title is a single-click collapse target (Chrome-style)
      // and the collapsed hint has no second chevron.
      const nameNode = await waitFor(
        () =>
          doc.querySelector(
            `#grouptab-panel .gt-group[data-group-id="${group!.id}"] .gt-group-name`,
          ) as HTMLElement | null,
        2000,
      );
      assert(nameNode, "sidebar group name missing");
      nameNode!.click();
      const sidebarCollapsed = await waitFor(
        () =>
          collapse?.isNativeCollapsed(group!.id) &&
          doc
            .querySelector(`#grouptab-panel .gt-group[data-group-id="${group!.id}"]`)
            ?.classList.contains("gt-collapsed")
            ? true
            : null,
        2500,
      );
      assert(sidebarCollapsed, "single click on group title did not collapse the group");
      const hint = await waitFor(
        () =>
          doc.querySelector(
            `#grouptab-panel .gt-group[data-group-id="${group!.id}"] .gt-collapsed-hint`,
          ) as HTMLElement | null,
        2000,
      );
      assert(hint, "collapsed hint missing");
      assert(!hint!.querySelector(".gt-icon, svg"), "collapsed hint still renders a second chevron");
      hint!.click();
      const sidebarExpanded = await waitFor(
        () => (!collapse?.isNativeCollapsed(group!.id) ? true : null),
        2500,
      );
      assert(sidebarExpanded, "single click on collapsed hint did not expand the group");
      return "singleClick=chip,title,hint";
    });

    await step("collapse.native", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      const result = await deps.execute("group.toggleCollapse", { groupId: group.id });
      assert(result.ok, `collapse failed: ${result.error ?? "unknown"}`);
      await delay(450);
      assert(collapse?.isNativeCollapsed(group.id), "collapse service reports not collapsed");
      const view = groups
        .getWindowSnapshot(windowId)
        .groups.find((item) => item.group.id === group!.id);
      assert(view && view.members.length === 2, "group members missing before collapse check");
      const style = doc.getElementById(`grouptab-visibility-${windowId}`);
      assert(style, "visibility style missing");
      const memberIds = view!.members.map((member) => member.tabId);
      for (const id of memberIds) {
        assert(
          style!.textContent?.includes(`data-id="${id}"] { display: none`),
          `hidden rule missing for tab ${id}`,
        );
      }
      assert(
        !style!.textContent?.includes("132px"),
        "collapsed group still reserves a 132px placeholder in the tab bar",
      );
      const displays = memberIds.map((id) => {
        const node = doc.querySelector(`.tabs-wrapper .tab[data-id="${id}"]`) as HTMLElement | null;
        assert(node, `member tab node missing: ${id}`);
        return win.getComputedStyle(node!).display;
      });
      assert(
        displays.every((value) => value === "none"),
        `collapsed group tabs still visible: ${displays.join(",")}`,
      );
      const collapsedChip = await waitFor(
        () =>
          doc.querySelector(
            `#grouptab-root .gt-chip[data-group-id="${group!.id}"][data-gt-placement="menubar"]`,
          ) as HTMLElement | null,
        2500,
      );
      assert(collapsedChip, "collapsed chip is not placed in the menu bar");
      assert(
        collapsedChip!.classList.contains("gt-chip-collapsed"),
        "collapsed chip not styled",
      );
      const menubarEl = doc.getElementById("toolbar-menubar");
      const helpEl = doc.getElementById("helpMenu");
      assert(menubarEl && helpEl, "menu bar anchors missing");
      const menubarRect = menubarEl!.getBoundingClientRect();
      const helpRect = helpEl!.getBoundingClientRect();
      const chipRect = collapsedChip!.getBoundingClientRect();
      assert(
        chipRect.top >= menubarRect.top - 1 && chipRect.bottom <= menubarRect.bottom + 1,
        `collapsed chip outside the menu bar row: chip=${chipRect.top}-${chipRect.bottom} bar=${menubarRect.top}-${menubarRect.bottom}`,
      );
      assert(
        chipRect.left >= helpRect.right - 1,
        `collapsed chip is not after Help: chip=${chipRect.left} helpRight=${helpRect.right}`,
      );
      assert(
        chipRect.width <= 136,
        `collapsed chip is not compact: width=${Math.round(chipRect.width)}`,
      );
      const sidebarCard = doc.querySelector(
        `#grouptab-panel .gt-group[data-group-id="${group.id}"]`,
      ) as HTMLElement | null;
      assert(sidebarCard?.classList.contains("gt-collapsed"), "sidebar group not collapsed");
      const sidebarMembers = sidebarCard!.querySelector(".gt-members") as HTMLElement | null;
      assert(sidebarMembers?.hidden === true, "collapsed group members still visible in sidebar");
      const collapsedHint = sidebarCard!.querySelector(".gt-collapsed-hint") as HTMLElement | null;
      assert(collapsedHint, "collapsed group hint missing");
      assert(
        !collapsedHint!.querySelector(".gt-icon, svg"),
        "collapsed hint renders a second chevron",
      );
      return `placement=menubar chip=${Math.round(chipRect.left)},${Math.round(chipRect.top)},${Math.round(chipRect.width)} hidden=${displays.length} sidebar=collapsed`;
    });

    await step("collapse.expand", async () => {
      assert(group && tabB, "missing group or tabs");
      const result = await deps.execute("group.toggleCollapse", {
        groupId: group.id,
        collapsed: false,
      });
      assert(result.ok, `expand failed: ${result.error ?? "unknown"}`);
      await delay(400);
      assert(!collapse?.isNativeCollapsed(group.id), "collapse service still collapsed");
      const view = groups
        .getWindowSnapshot(windowId)
        .groups.find((item) => item.group.id === group!.id);
      assert(view && view.members.length === 2, "group members missing after expand");
      const displays = view!.members.map((member) => {
        const node = doc.querySelector(
          `.tabs-wrapper .tab[data-id="${member.tabId}"]`,
        ) as HTMLElement | null;
        return node ? win.getComputedStyle(node).display : "missing";
      });
      assert(
        displays.every((value) => value !== "none" && value !== "missing"),
        `tabs still hidden: ${displays.join(",")}`,
      );
      const sidebarCard = doc.querySelector(
        `#grouptab-panel .gt-group[data-group-id="${group.id}"]`,
      ) as HTMLElement | null;
      assert(sidebarCard && !sidebarCard.classList.contains("gt-collapsed"), "sidebar group still collapsed");
      const sidebarMembers = sidebarCard!.querySelector(".gt-members") as HTMLElement | null;
      assert(sidebarMembers && sidebarMembers.hidden === false, "sidebar members still hidden");
      const expandedChip = await waitFor(
        () =>
          doc.querySelector(
            `#grouptab-root .gt-chip[data-group-id="${group!.id}"][data-gt-placement="tabbar"]`,
          ) as HTMLElement | null,
        2500,
      );
      assert(expandedChip, "expanded chip did not return to the tab bar");
      const memberRects = view!.members.map((member) => {
        const node = doc.querySelector(
          `.tabs-wrapper .tab[data-id="${member.tabId}"]`,
        ) as HTMLElement | null;
        assert(node, `member node missing after expand: ${member.tabId}`);
        return node!.getBoundingClientRect();
      });
      const firstTabLeft = Math.min(...memberRects.map((rect) => rect.left));
      const expandedChipRect = expandedChip!.getBoundingClientRect();
      assert(
        expandedChipRect.right <= firstTabLeft + 1,
        `expanded chip does not lead its tabs: chipRight=${expandedChipRect.right} firstTab=${firstTabLeft}`,
      );
      assert(
        firstTabLeft - expandedChipRect.right <= 12,
        `expanded chip is detached from its tabs: gap=${firstTabLeft - expandedChipRect.right}`,
      );
      assert(
        expandedChipRect.width <= 136,
        `expanded chip is not compact: width=${Math.round(expandedChipRect.width)}`,
      );
      assert(
        !expandedChip!.querySelector(".gt-chip-count"),
        "expanded chip should hide the tab count to stay compact",
      );
      return `placement=tabbar chip=${Math.round(expandedChipRect.left)},${Math.round(expandedChipRect.width)} gap=${Math.round(firstTabLeft - expandedChipRect.right)} display=${displays.join("/")} sidebar=expanded`;
    });

    /**
     * Regression guard for the real-mouse failure: dispatch a full Gecko mouse
     * sequence through nsIDOMWindowUtils, which (unlike element.click()) also
     * produces pointerdown/mousedown/pointerup/mouseup. The chip must opt out
     * of the native tab bar's window-drag region, or Windows classifies its
     * pixels as HTCAPTION and never delivers real clicks to the page.
     */
    await step("collapse.mouse_sequence", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      if (collapse?.isNativeCollapsed(group.id)) {
        const reset = await deps.execute("group.toggleCollapse", {
          groupId: group.id,
          collapsed: false,
        });
        assert(reset.ok, `reset expand failed: ${reset.error ?? "unknown"}`);
        await delay(350);
      }
      const utils =
        (win as any).windowUtils ??
        (win as any)
          .QueryInterface((globalThis as any).Ci.nsIInterfaceRequestor)
          .getInterface((globalThis as any).Ci.nsIDOMWindowUtils);
      assert(utils && typeof utils.sendMouseEvent === "function", "windowUtils.sendMouseEvent unavailable");
      const eventTypes = [
        "pointerover",
        "pointerenter",
        "pointermove",
        "pointerdown",
        "mousedown",
        "pointerup",
        "mouseup",
        "click",
      ];
      const realClick = async (
        selector: string,
        label: string,
      ): Promise<{ events: string[]; x: number; y: number }> => {
        const el = doc.querySelector(selector) as HTMLElement | null;
        assert(el, `${label} missing`);
        const rect = el!.getBoundingClientRect();
        assert(rect.width > 0 && rect.height > 0, `${label} has zero size`);
        const x = Math.round(rect.left + rect.width / 2);
        const y = Math.round(rect.top + rect.height / 2);
        const events: string[] = [];
        const capture = (event: Event): void => {
          const pointer = event as MouseEvent;
          events.push(`${event.type}:b${pointer.button ?? "?"}`);
        };
        for (const type of eventTypes) {
          el!.addEventListener(type, capture, true);
        }
        try {
          utils.sendMouseEvent("mousemove", x, y, 0, 0, 0);
          await delay(80);
          utils.sendMouseEvent("mousedown", x, y, 0, 1, 0);
          await delay(60);
          utils.sendMouseEvent("mouseup", x, y, 0, 1, 0);
          await delay(700);
        } finally {
          for (const type of eventTypes) {
            el!.removeEventListener(type, capture, true);
          }
        }
        return { events, x, y };
      };
      const chipSelector = `#grouptab-root .gt-chip[data-group-id="${group.id}"]`;
      const initialChip = doc.querySelector(chipSelector) as HTMLElement | null;
      assert(initialChip, "group chip missing before windowUtils click");
      const chipDragStyle = win
        .getComputedStyle(initialChip!)
        .getPropertyValue("-moz-window-dragging");
      assert(
        chipDragStyle.trim() === "no-drag",
        `group chip is missing -moz-window-dragging: no-drag (got "${chipDragStyle}")`,
      );
      const chipFirst = await realClick(chipSelector, "group chip");
      assert(
        collapse?.isNativeCollapsed(group.id),
        `first windowUtils click did not collapse chip (events=${chipFirst.events.join(",")}, at ${chipFirst.x},${chipFirst.y})`,
      );
      assert(
        initialChip!.getAttribute("aria-expanded") === "false",
        `collapsed chip aria-expanded=${String(initialChip!.getAttribute("aria-expanded"))}`,
      );
      assert(
        initialChip!.getAttribute("data-gt-placement") === "menubar",
        `chip did not move to the menu bar after collapse: ${String(initialChip!.getAttribute("data-gt-placement"))}`,
      );
      const chipSecond = await realClick(chipSelector, "collapsed group chip");
      assert(
        !collapse?.isNativeCollapsed(group.id),
        `second windowUtils click did not expand chip (events=${chipSecond.events.join(",")})`,
      );
      assert(
        initialChip!.getAttribute("aria-expanded") === "true",
        `expanded chip aria-expanded=${String(initialChip!.getAttribute("aria-expanded"))}`,
      );
      assert(
        initialChip!.getAttribute("data-gt-placement") === "tabbar",
        `chip did not return to the tab bar after expand: ${String(initialChip!.getAttribute("data-gt-placement"))}`,
      );
      const headerSelector = `#grouptab-panel .gt-group[data-group-id="${group.id}"] .gt-group-name`;
      const nameFirst = await realClick(headerSelector, "sidebar group name");
      assert(
        collapse?.isNativeCollapsed(group.id),
        `windowUtils click did not collapse sidebar name (events=${nameFirst.events.join(",")}, at ${nameFirst.x},${nameFirst.y})`,
      );
      const hint = await realClick(
        `#grouptab-panel .gt-group[data-group-id="${group.id}"] .gt-collapsed-hint`,
        "sidebar collapsed hint",
      );
      assert(
        !collapse?.isNativeCollapsed(group.id),
        `windowUtils click did not expand sidebar hint (events=${hint.events.join(",")}, at ${hint.x},${hint.y})`,
      );
      return `dragStyle=${chipDragStyle || "(empty)"} | chip1=${chipFirst.events.join(",")} | chip2=${chipSecond.events.join(",")} | name=${nameFirst.events.join(",")} | hint=${hint.events.join(",")}`;
    });

    await step("lock.block", async () => {
      assert(group && tabA, "missing group or tabs");
      assert((await deps.execute("group.lock", { groupId: group.id })).ok, "lock failed");
      const before = tabPort.listTabs(windowId).length;
      const blocked = await deps.execute("group.close", { groupId: group.id });
      assert(blocked.cancelled === true, "close was not cancelled");
      assert(blocked.reason === "group is locked", `unexpected reason: ${String(blocked.reason)}`);
      const after = tabPort.listTabs(windowId).length;
      assert(before === after, `tab count changed ${before} -> ${after}`);
      assert((await deps.execute("group.unlock", { groupId: group.id })).ok, "unlock failed");
      return `reason=${blocked.reason}`;
    });

    await step("group.close", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      const result = await deps.execute("group.close", { groupId: group.id });
      assert(result.ok, `close failed: ${result.error ?? "unknown"}`);
      const closed = result.value as { closedTabs: number };
      assert(closed.closedTabs === 2, `closedTabs=${closed.closedTabs}`);
      await delay(500);
      const liveIds = tabPort.listTabs(windowId).map((tab) => tab.tabId);
      assert(!liveIds.includes(tabA) && !liveIds.includes(tabB), "tabs still live after close");
      return `closedTabs=${closed.closedTabs}`;
    });

    await step("group.undo", async () => {
      assert(group, "missing group");
      const result = await deps.execute("group.undo", {});
      assert(result.ok, `undo failed: ${result.error ?? "unknown"}`);
      const value = result.value as { kind: string; restored: number };
      assert(value.kind === "close" && value.restored === 2, `undo result=${JSON.stringify(value)}`);
      await delay(500);
      const view = groups
        .getWindowSnapshot(windowId)
        .groups.find((item) => item.group.id === group!.id);
      assert(view && view.members.length === 2, `members after undo=${view?.members.length ?? 0}`);
      const liveIds = tabPort.listTabs(windowId).map((tab) => tab.tabId);
      tabA = view!.members[0]?.tabId;
      tabB = view!.members[1]?.tabId;
      assert(tabA && tabB && liveIds.includes(tabA) && liveIds.includes(tabB), "restored tabs not live");
      return `restored=${value.restored}`;
    });

    await step("reading.queue", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      const reading = services.get<any>("readingQueue");
      const live = tabPort.listTabs(windowId);
      const itemA = live.find((tab) => tab.tabId === tabA)?.itemID;
      const itemB = live.find((tab) => tab.tabId === tabB)?.itemID;
      assert(itemA !== undefined && itemB !== undefined, "note itemIDs missing");
      await deps.execute("tab.select", { tabId: tabA });
      const added = await deps.execute("reading.addCurrent", {});
      assert(added.ok, `add current failed: ${added.error ?? "unknown"}`);
      assert((added.value as any)?.itemID === itemA, "wrong item tracked");
      assert(
        (await deps.execute("reading.setStatus", { itemID: itemA, status: "reading" })).ok,
        "setStatus failed",
      );
      let progress = reading.groupProgress(windowId, group.id);
      assert(
        progress.total === 2 && progress.reading === 1,
        `unexpected progress ${JSON.stringify(progress)}`,
      );
      await deps.execute("tab.select", { tabId: tabB });
      const next1 = await deps.execute("reading.next", { groupId: group.id });
      assert(next1.ok && (next1.value as any)?.tabId === tabA, "next did not pick reading tab");
      assert(tabPort.getSelectedTabId(windowId) === tabA, "next did not select tab");
      await deps.execute("reading.setStatus", { itemID: itemA, status: "done" });
      const next2 = await deps.execute("reading.next", { groupId: group.id });
      assert(next2.ok && (next2.value as any)?.tabId === tabB, "next did not pick to-read tab");
      await deps.execute("reading.setStatus", { itemID: itemB, status: "done" });
      const none = await deps.execute("reading.next", { groupId: group.id });
      assert(none.ok && none.value === null, "next should be null when all done");
      return `itemA=${itemA} itemB=${itemB} done=2`;
    });

    await step("workspace.roundtrip", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      const wsResult = await deps.execute("workspace.save", { name: "Smoke WS" });
      assert(wsResult.ok, `save failed: ${wsResult.error ?? "unknown"}`);
      const ws = wsResult.value as any;
      assert(
        ws.groups?.length === 1 && ws.groups[0].tabs?.length === 2,
        "workspace content mismatch",
      );
      const opened = await deps.execute("workspace.open", { id: ws.id, mode: "replace" });
      assert(opened.ok, `open failed: ${opened.error ?? "unknown"}`);
      const openValue = opened.value as any;
      assert(
        openValue.opened === 2 && openValue.missing === 0,
        `open result ${JSON.stringify(openValue)}`,
      );
      let snapshot = groups.getWindowSnapshot(windowId);
      assert(snapshot.groups.length === 1, `groups after replace=${snapshot.groups.length}`);
      const newView = snapshot.groups[0]!;
      assert(newView.group.name === "Smoke Group", `group name=${newView.group.name}`);
      assert(newView.members.length === 2, `members after replace=${newView.members.length}`);
      const oldTabA = tabA;
      group = newView.group;
      tabA = newView.members[0]!.tabId;
      tabB = newView.members[1]!.tabId;
      assert(
        !tabPort.listTabs(windowId).some((tab) => tab.tabId === oldTabA),
        "old tab still live",
      );
      const recovery = services.get<any>("recovery");
      assert(
        recovery.list().some((meta: any) => meta.kind === "pre-open"),
        "pre-open snapshot missing",
      );
      assert(
        recovery.listHistory().some((entry: any) => entry.kind === "workspace-open"),
        "workspace history missing",
      );

      // Append adds another copy, then clean it up again.
      const appended = await deps.execute("workspace.open", { id: ws.id, mode: "append" });
      assert(appended.ok && (appended.value as any).opened === 2, "append failed");
      const afterAppend = groups.getWindowSnapshot(windowId);
      assert(afterAppend.groups.length === 2, `groups after append=${afterAppend.groups.length}`);
      const extra = afterAppend.groups.find((view) => view.group.id !== group!.id);
      assert(extra, "appended group missing");
      assert(
        (await deps.execute("group.delete", { groupId: extra!.group.id })).ok,
        "delete appended group failed",
      );
      const keep = new Set([tabA, tabB]);
      const strayTabs = tabPort.listTabs(windowId).filter((tab) => !tab.pinned && !keep.has(tab.tabId));
      for (const tab of strayTabs) {
        await deps.execute("tab.close", { tabId: tab.tabId });
      }

      // Export to the data directory and re-import.
      const exported = await deps.execute("workspace.export", { id: ws.id });
      assert(exported.ok, `export failed: ${exported.error ?? "unknown"}`);
      const path = (exported.value as { path: string }).path;
      assert(await IOUtils.exists(path), "export file missing");
      const text = await IOUtils.readUTF8(path);
      const imported = await deps.execute("workspace.import", { json: text });
      assert(imported.ok, `import failed: ${imported.error ?? "unknown"}`);
      const importedWs = imported.value as any;
      assert(importedWs.name === "Smoke WS (2)", `imported name=${importedWs.name}`);
      await deps.execute("workspace.delete", { id: importedWs.id });
      await deps.execute("workspace.delete", { id: ws.id });
      return `ws=${ws.name} opened=${openValue.opened} groupsAfterAppend=${afterAppend.groups.length} export=${path.slice(path.lastIndexOf("workspaces"))}`;
    });

    await step("recovery.restore", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      const recovery = services.get<any>("recovery");
      const snapResult = await deps.execute("recovery.snapshot", {});
      assert(snapResult.ok, `snapshot failed: ${snapResult.error ?? "unknown"}`);
      const snap = snapResult.value as any;
      assert((await deps.execute("group.unbindTab", { tabId: tabB })).ok, "unbind failed");
      let view = groups
        .getWindowSnapshot(windowId)
        .groups.find((item) => item.group.id === group!.id);
      assert(view?.members.length === 1, "unbind did not change members");
      const restored = await deps.execute("recovery.restoreSnapshot", { id: snap.id });
      assert(restored.ok, `restore failed: ${restored.error ?? "unknown"}`);
      const restoreValue = restored.value as any;
      assert(
        restoreValue.bindings === 2 && restoreValue.opened === 0,
        `restore result ${JSON.stringify(restoreValue)}`,
      );
      view = groups.getWindowSnapshot(windowId).groups.find((item) => item.group.id === group!.id);
      assert(view?.members.length === 2, "snapshot restore did not rebind tab");

      // Close the group, then restore it from recovery history (reopens notes).
      const closed = await deps.execute("group.close", { groupId: group.id });
      assert(closed.ok && (closed.value as any).closedTabs === 2, "close before history restore failed");
      await delay(300);
      const entry = recovery.listHistory().find((item: any) => item.kind === "group-close");
      assert(entry, "group-close history entry missing");
      const histRestored = await deps.execute("recovery.restoreHistory", { entryId: entry.id });
      assert(histRestored.ok, `history restore failed: ${histRestored.error ?? "unknown"}`);
      assert(
        (histRestored.value as any).restored === 2,
        `history restored=${(histRestored.value as any).restored}`,
      );
      view = groups.getWindowSnapshot(windowId).groups.find((item) => item.group.id === group!.id);
      assert(view?.members.length === 2, "history restore did not rebind tabs");
      tabA = view!.members[0]!.tabId;
      tabB = view!.members[1]!.tabId;
      const live = tabPort.listTabs(windowId).map((tab) => tab.tabId);
      assert(live.includes(tabA) && live.includes(tabB), "restored tabs not live");
      // Wait for the restored tab DOM nodes so later UI steps see rendered tabs.
      const nodeA = await waitFor(
        () => doc.querySelector(`.tabs-wrapper .tab[data-id="${tabA}"]`),
        2500,
      );
      const nodeB = await waitFor(
        () => doc.querySelector(`.tabs-wrapper .tab[data-id="${tabB}"]`),
        2500,
      );
      assert(nodeA && nodeB, "restored tab nodes not rendered");
      await delay(150);
      return `snapshot=${snap.kind} restoredBindings=${restoreValue.bindings} historyRestored=${(histRestored.value as any).restored}`;
    });

    await step("group.sort", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      const desc = await deps.execute("group.sort", {
        groupId: group.id,
        by: "title",
        direction: "desc",
      });
      assert(desc.ok, `sort desc failed: ${desc.error ?? "unknown"}`);
      let view = groups.getWindowSnapshot(windowId).groups.find((item) => item.group.id === group!.id);
      assert(view && view.members.length === 2, "members after desc sort missing");
      const descFirst = view!.members[0]!.descriptor.title;
      const descLast = view!.members[1]!.descriptor.title;
      assert(
        descFirst.localeCompare(descLast, undefined, { sensitivity: "base" }) >= 0,
        `desc order wrong: ${descFirst} / ${descLast}`,
      );
      const asc = await deps.execute("group.sort", {
        groupId: group.id,
        by: "title",
        direction: "asc",
      });
      assert(asc.ok, `sort asc failed: ${asc.error ?? "unknown"}`);
      view = groups.getWindowSnapshot(windowId).groups.find((item) => item.group.id === group!.id);
      const ascFirst = view!.members[0]!.descriptor.title;
      const ascLast = view!.members[1]!.descriptor.title;
      assert(
        ascFirst.localeCompare(ascLast, undefined, { sensitivity: "base" }) <= 0,
        `asc order wrong: ${ascFirst} / ${ascLast}`,
      );
      tabA = view!.members[0]!.tabId;
      tabB = view!.members[1]!.tabId;
      return `desc=${descFirst} | ${descLast}; asc=${ascFirst} | ${ascLast}`;
    });

    await step("duplicates.cleanup", async () => {
      assert(group && tabA, "missing group or tabs");
      const itemA = tabPort.listTabs(windowId).find((tab) => tab.tabId === tabA)?.itemID;
      assert(itemA !== undefined, "note item missing");
      const before = new Set(tabPort.listTabs(windowId).map((tab) => tab.tabId));
      await Zotero.Notes.open(itemA, null, {
        title: "Group Tab Smoke duplicate",
        openInBackground: true,
        allowDuplicate: true,
      });
      const dupTab = await waitFor(
        () =>
          tabPort
            .listTabs(windowId)
            .find((tab) => !before.has(tab.tabId) && tab.itemID === itemA) ?? null,
        3000,
      );
      assert(dupTab, "duplicate tab did not open");
      const scan = await deps.execute("duplicates.scan", {});
      const dupGroups = ((scan.value as any)?.groups ?? []) as any[];
      assert(
        dupGroups.some((entry) => entry.itemID === itemA && entry.tabs.length >= 2),
        "duplicate not detected",
      );
      const kept = await deps.execute("duplicates.keepOne", { itemID: itemA });
      assert(kept.ok && (kept.value as any).closed >= 1, "keepOne failed");
      await delay(250);
      assert(
        !tabPort.listTabs(windowId).some((tab) => tab.tabId === dupTab!.tabId),
        "duplicate tab still live",
      );
      assert(tabPort.listTabs(windowId).some((tab) => tab.tabId === tabA), "original tab closed");
      return `duplicates=${dupGroups.length} closed=${(kept.value as any).closed}`;
    });

    await step("batch.open", async () => {
      assert(group && tabA, "missing group or tabs");
      const noteItemID = createdNoteIds[0];
      assert(typeof noteItemID === "number", "note item missing");
      await deps.execute("tab.select", { tabId: "zotero-pane" });
      await delay(200);
      await (win as any).ZoteroPane.selectItem(noteItemID);
      const libraryPort = services.get<any>("libraryPort");
      let selectedIds: number[] = [];
      const deadline = Date.now() + 2500;
      while (Date.now() < deadline) {
        selectedIds = await libraryPort.getSelectedItemIDs(windowId);
        if (selectedIds.includes(noteItemID)) {
          break;
        }
        await delay(80);
      }
      assert(
        selectedIds.includes(noteItemID),
        `note not selected in library: ${selectedIds.join(",")}`,
      );
      const result = await deps.execute("batch.openSelected", { groupName: "Batch Smoke" });
      assert(result.ok, `batch open failed: ${result.error ?? "unknown"}`);
      const value = result.value as any;
      assert(
        value && value.opened === 1 && value.skipped === 0,
        `batch result ${JSON.stringify(value)}`,
      );
      const batchView = groups
        .getWindowSnapshot(windowId)
        .groups.find((item) => item.group.name === "Batch Smoke");
      assert(batchView && batchView.members.length === 1, "batch group missing");
      const batchTabId = batchView!.members[0]!.tabId;
      assert(
        (await deps.execute("group.delete", { groupId: batchView!.group.id })).ok,
        "delete batch group failed",
      );
      if (tabPort.listTabs(windowId).some((tab) => tab.tabId === batchTabId)) {
        await deps.execute("tab.close", { tabId: batchTabId });
      }
      await deps.execute("tab.select", { tabId: tabA });
      return `opened=${value.opened} skipped=${value.skipped} group=${batchView!.group.name}`;
    });

    await step("palette.hotkeys", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      await deps.execute("tab.select", { tabId: tabB });
      await delay(150);
      const body = doc.body ?? doc.documentElement;
      const key = (init: Record<string, unknown>) => {
        const event = new (win as any).KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          ...init,
        });
        body.dispatchEvent(event);
        return event;
      };
      key({ key: "1", code: "Digit1", altKey: true });
      const jumped = await waitFor(
        () => (tabPort.getSelectedTabId(windowId) === tabA ? true : null),
        2000,
      );
      assert(jumped, "Alt+1 did not focus first group");

      await deps.execute("tab.select", { tabId: tabB });
      await delay(150);
      key({ key: "ArrowRight", code: "ArrowRight", ctrlKey: true, shiftKey: true });
      const cycled = await waitFor(
        () => (tabPort.getSelectedTabId(windowId) === tabA ? true : null),
        2000,
      );
      assert(cycled, "Ctrl+Shift+ArrowRight did not cycle group");

      await deps.execute("tab.select", { tabId: tabB });
      await delay(150);
      const paletteEvent = key({ key: "k", code: "KeyK", ctrlKey: true });
      assert(paletteEvent.defaultPrevented, "Ctrl+K was not handled");
      const backdrop = await waitFor(() => doc.querySelector(".gt-palette-backdrop"), 2000);
      assert(backdrop, "palette did not open");
      const input = backdrop!.querySelector(".gt-palette-input") as HTMLInputElement | null;
      assert(input, "palette input missing");
      input!.value = "Smoke Group";
      input!.dispatchEvent(new (win as any).Event("input", { bubbles: true }));
      const row = await waitFor(
        () => backdrop!.querySelector('.gt-palette-item[data-palette-kind="group"]'),
        2000,
      );
      assert(row, "palette group result missing");
      const rowTitle = row!.querySelector(".gt-palette-title")?.textContent ?? "";
      assert(rowTitle === "Smoke Group", `unexpected palette title ${rowTitle}`);
      row!.dispatchEvent(new (win as any).MouseEvent("click", { bubbles: true }));
      const closed = await waitFor(
        () => (!doc.querySelector(".gt-palette-backdrop") ? true : null),
        2000,
      );
      assert(closed, "palette did not close");
      const focused = await waitFor(
        () => (tabPort.getSelectedTabId(windowId) === tabA ? true : null),
        2000,
      );
      assert(focused, "palette group action did not focus group");
      return `alt1=ok cycle=ok palette="${rowTitle}"`;
    });

    await step("rules.wizard", async () => {
      assert(group && tabA, "missing group or tabs");
      const targetGroup = (await deps.execute("group.create", { name: "Rule Target", bindActive: false }))
        .value as any;
      const autoGroup = (await deps.execute("group.create", { name: "Auto Target", bindActive: false }))
        .value as any;
      assert(targetGroup?.id && autoGroup?.id, "rule target groups missing");

      const openNote = async (title: string): Promise<{ noteID: number; tabId: string }> => {
        const note = new Zotero.Item("note");
        note.setNote(`<p>${title}</p>`);
        note.libraryID = Zotero.Libraries.userLibraryID;
        await note.saveTx();
        createdNoteIds.push(note.id);
        const before = new Set(tabPort.listTabs(windowId).map((tab) => tab.tabId));
        await Zotero.Notes.open(note.id, null, {
          title,
          openInBackground: true,
          allowDuplicate: true,
        });
        const opened = await waitFor(
          () => tabPort.listTabs(windowId).find((tab) => !before.has(tab.tabId) && tab.itemID === note.id) ?? null,
          4000,
        );
        assert(opened, `note tab did not open: ${title}`);
        return { noteID: note.id, tabId: opened!.tabId };
      };

      const suggestTab = await openNote("Group Tab smoke rule note");
      const suggestRule = (
        await deps.execute("rules.create", {
          name: "Smoke Suggest",
          combinator: "all",
          conditions: [{ field: "title", operator: "contains", value: "rule note" }],
          action: { type: "suggest", groupId: targetGroup.id },
        })
      ).value as any;
      assert(suggestRule?.id, "suggest rule not created");
      const preview = await deps.execute("wizard.preview", {});
      assert(preview.ok, `wizard preview failed: ${preview.error ?? "unknown"}`);
      const suggestions = ((preview.value as any)?.suggestions ?? []) as any[];
      assert(
        suggestions.some((item) => item.tabId === suggestTab.tabId && item.groupId === targetGroup.id),
        `wizard suggestion missing: ${JSON.stringify(suggestions)}`,
      );
      const applied = await deps.execute("wizard.apply", { tabIds: [suggestTab.tabId] });
      assert(applied.ok && (applied.value as any).applied === 1, "wizard apply failed");
      let snapshot = groups.getWindowSnapshot(windowId);
      assert(
        snapshot.bindings.some((b) => b.tabId === suggestTab.tabId && b.groupId === targetGroup.id),
        "wizard did not bind suggested tab",
      );

      const autoRule = (
        await deps.execute("rules.create", {
          name: "Smoke Auto",
          combinator: "all",
          conditions: [{ field: "title", operator: "contains", value: "auto-rule" }],
          action: { type: "assign", groupId: autoGroup.id },
        })
      ).value as any;
      assert(autoRule?.id, "auto rule not created");
      const autoTab = await openNote("Group Tab smoke auto-rule note");
      const autoBound = await waitFor(
        () =>
          groups
            .getWindowSnapshot(windowId)
            .bindings.some((b) => b.tabId === autoTab.tabId && b.groupId === autoGroup.id)
            ? true
            : null,
        4000,
      );
      assert(autoBound, "auto rule did not bind new tab");

      // Cleanup rule artefacts so later steps only see the main group.
      for (const ruleId of [suggestRule.id, autoRule.id]) {
        await deps.execute("rules.delete", { id: ruleId });
      }
      for (const groupId of [targetGroup.id, autoGroup.id]) {
        await deps.execute("group.delete", { groupId });
      }
      for (const tabId of [suggestTab.tabId, autoTab.tabId]) {
        if (tabPort.listTabs(windowId).some((tab) => tab.tabId === tabId)) {
          await deps.execute("tab.close", { tabId });
        }
      }
      await deps.execute("tab.select", { tabId: tabA });
      snapshot = groups.getWindowSnapshot(windowId);
      assert(
        !snapshot.groups.some((view) => view.group.id === targetGroup.id || view.group.id === autoGroup.id),
        "rule target groups not removed",
      );
      return `suggestions=${suggestions.length} applied=1 autoAssigned=1`;
    });

    await step("focus.mode", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      const focusService = services.get<any>("focusMode");
      const note = new Zotero.Item("note");
      note.setNote("<p>Focus other note</p>");
      note.libraryID = Zotero.Libraries.userLibraryID;
      await note.saveTx();
      createdNoteIds.push(note.id);
      const before = new Set(tabPort.listTabs(windowId).map((tab) => tab.tabId));
      await Zotero.Notes.open(note.id, null, {
        title: "Group Tab smoke focus other",
        openInBackground: true,
        allowDuplicate: true,
      });
      const otherTab = await waitFor(
        () => tabPort.listTabs(windowId).find((tab) => !before.has(tab.tabId) && tab.itemID === note.id) ?? null,
        4000,
      );
      assert(otherTab, "focus other tab did not open");
      const otherGroup = (await deps.execute("group.create", { name: "Focus Other", bindActive: false }))
        .value as any;
      assert(
        (await deps.execute("group.bindTab", { tabId: otherTab!.tabId, groupId: otherGroup.id })).ok,
        "bind focus other failed",
      );
      const ws = (await deps.execute("workspace.save", { name: "Focus WS" })).value as any;
      assert(ws?.id && ws.groups?.length === 2, "focus workspace not saved");
      await deps.execute("tab.select", { tabId: otherTab!.tabId });
      await delay(150);

      const entered = await deps.execute("focus.enter", { groupId: group.id });
      assert(entered.ok, `focus enter failed: ${entered.error ?? "unknown"}`);
      assert(focusService.isFocused(windowId, group.id), "focus service not focused");
      const focusedTab = await waitFor(
        () => (tabPort.getSelectedTabId(windowId) === tabA ? true : null),
        2000,
      );
      assert(focusedTab, "focus did not select group tab");
      const focusStyle = doc.getElementById(`grouptab-focus-${windowId}`);
      assert(focusStyle, "focus style missing");
      assert(
        focusStyle!.textContent?.includes(`data-id="${otherTab!.tabId}"`),
        "focus style does not hide other tab",
      );
      const exited = await deps.execute("focus.exit", {});
      assert(exited.ok && !focusService.isFocused(windowId), "focus exit failed");
      assert(!doc.getElementById(`grouptab-focus-${windowId}`), "focus style not removed");

      const switched = await deps.execute("focus.switchWorkspace", {
        workspaceId: ws.id,
        closeCurrent: true,
      });
      assert(switched.ok, `focus switch failed: ${switched.error ?? "unknown"}`);
      const sw = switched.value as any;
      assert(sw.opened === 3 && sw.focusedGroupId, `switch result ${JSON.stringify(sw)}`);
      assert(focusService.isFocused(windowId, sw.focusedGroupId), "focus not set after switch");
      let snap = groups.getWindowSnapshot(windowId);
      const focusedView = snap.groups.find((view) => view.group.id === sw.focusedGroupId);
      assert(focusedView && focusedView.members.length === 2, "focused group members missing");
      group = focusedView!.group;
      tabA = focusedView!.members[0]!.tabId;
      tabB = focusedView!.members[1]!.tabId;

      // Cleanup: exit focus, remove workspace and the second created group/tab.
      await deps.execute("focus.exit", {});
      await deps.execute("workspace.delete", { id: ws.id });
      snap = groups.getWindowSnapshot(windowId);
      const otherView = snap.groups.find((view) => view.group.id !== group!.id);
      if (otherView) {
        const memberTab = otherView.members[0]?.tabId;
        await deps.execute("group.delete", { groupId: otherView.group.id });
        if (memberTab && tabPort.listTabs(windowId).some((tab) => tab.tabId === memberTab)) {
          await deps.execute("tab.close", { tabId: memberTab });
        }
      }
      await deps.execute("tab.select", { tabId: tabA });
      return `entered=1 switchedOpened=${sw.opened} focused=${focusedView!.group.name}`;
    });

    await step("group.notes", async () => {
      assert(group && tabA, "missing group or tabs");
      const groupNotes = services.get<any>("groupNotes");
      await deps.execute("tab.select", { tabId: tabA });
      await delay(150);
      const noteAID = tabPort.listTabs(windowId).find((tab) => tab.tabId === tabA)?.itemID;
      assert(noteAID !== undefined, "note A item missing");
      const bound = await deps.execute("groupNotes.bind", { groupId: group.id });
      assert(bound.ok, `bind current note failed: ${bound.error ?? "unknown"}`);
      assert((bound.value as any)?.noteItemID === noteAID, "bound wrong note");
      const slotNode = await waitFor(
        () => doc.querySelector(`#grouptab-panel .gt-group-notes[data-group-note="${noteAID}"]`),
        2000,
      );
      assert(slotNode, "group note slot not rendered");
      assert((await deps.execute("groupNotes.unbind", { groupId: group.id })).ok, "unbind failed");
      assert(Zotero.Items.get(noteAID), "note deleted on unbind");

      const created = await deps.execute("groupNotes.create", { groupId: group.id });
      assert(created.ok, `create project note failed: ${created.error ?? "unknown"}`);
      const createdNoteID = (created.value as any)?.noteItemID;
      assert(typeof createdNoteID === "number" && Zotero.Items.get(createdNoteID), "created note missing");
      createdNoteIds.push(createdNoteID);
      const opened = await deps.execute("groupNotes.open", { groupId: group.id });
      assert(opened.ok, `open project note failed: ${opened.error ?? "unknown"}`);
      const openedTab = (opened.value as any)?.tabId;
      assert(openedTab && tabPort.listTabs(windowId).some((tab) => tab.tabId === openedTab), "project note tab missing");
      const selectedOpened = await waitFor(
        () => (tabPort.getSelectedTabId(windowId) === openedTab ? true : null),
        2000,
      );
      assert(selectedOpened, "project note tab not selected");
      if (tabPort.listTabs(windowId).some((tab) => tab.tabId === openedTab)) {
        await deps.execute("tab.close", { tabId: openedTab });
      }

      const tempGroup = (await deps.execute("group.create", { name: "Notes Temp", bindActive: false }))
        .value as any;
      assert(
        (await deps.execute("groupNotes.bind", { groupId: tempGroup.id, noteItemID: createdNoteID })).ok,
        "bind temp note failed",
      );
      assert((await deps.execute("group.delete", { groupId: tempGroup.id })).ok, "delete temp group failed");
      const unbound = await waitFor(() => (!groupNotes.get(tempGroup.id) ? true : null), 2000);
      assert(unbound, "binding not removed after group delete");
      assert(Zotero.Items.get(createdNoteID), "note deleted with group");
      await deps.execute("tab.select", { tabId: tabA });
      return `bound=${noteAID} created=${createdNoteID} openedTab=1`;
    });

    await step("collection.sync", async () => {
      assert(group && tabA && tabB, "missing group or tabs");
      const libraryPort = services.get<any>("libraryPort");
      const collectionSync = services.get<any>("collectionSync");
      const noteAID = tabPort.listTabs(windowId).find((tab) => tab.tabId === tabA)?.itemID;
      const noteBID = tabPort.listTabs(windowId).find((tab) => tab.tabId === tabB)?.itemID;
      assert(noteAID !== undefined && noteBID !== undefined, "group note items missing");

      const colNote = new Zotero.Item("note");
      colNote.setNote("<p>Collection note</p>");
      colNote.libraryID = Zotero.Libraries.userLibraryID;
      await colNote.saveTx();
      createdNoteIds.push(colNote.id);
      const createdCol = await libraryPort.createCollection("Smoke Collection", [noteBID, colNote.id]);
      assert(createdCol?.id, "collection create failed");
      const colID = createdCol.id;

      const linked = await deps.execute("collectionSync.link", { groupId: group.id, collectionID: colID });
      assert(linked.ok, `link failed: ${linked.error ?? "unknown"}`);
      assert(collectionSync.getByGroup(group.id)?.collectionID === colID, "link not stored");

      const beforeTabs = new Set(tabPort.listTabs(windowId).map((tab) => tab.tabId));
      await Zotero.Notes.open(colNote.id, null, {
        title: "Group Tab smoke collection note",
        openInBackground: true,
        allowDuplicate: true,
      });
      const colTab = await waitFor(
        () => tabPort.listTabs(windowId).find((tab) => !beforeTabs.has(tab.tabId) && tab.itemID === colNote.id) ?? null,
        4000,
      );
      assert(colTab, "collection note tab did not open");
      const autoBound = await waitFor(
        () =>
          groups
            .getWindowSnapshot(windowId)
            .bindings.some((binding) => binding.tabId === colTab!.tabId && binding.groupId === group!.id)
            ? true
            : null,
        4000,
      );
      assert(autoBound, "collection auto-assign failed");

      const confirmUpdate = await deps.execute("collectionSync.pushGroup", { groupId: group.id });
      const updateValue = confirmUpdate.value as any;
      assert(
        confirmUpdate.ok && updateValue?.needsConfirm === true && updateValue.mode === "update",
        `update confirm wrong: ${JSON.stringify(updateValue)}`,
      );
      const updated = await deps.execute("collectionSync.pushGroup", { groupId: group.id, confirmed: true });
      assert(updated.ok, `push update failed: ${updated.error ?? "unknown"}`);
      assert((updated.value as any)?.added === 1, `update added=${(updated.value as any)?.added}`);
      const colItems = await libraryPort.getCollectionItemIDs(colID);
      assert(colItems.includes(noteAID) && colItems.includes(noteBID), "collection items missing after update");

      const createNote = new Zotero.Item("note");
      createNote.setNote("<p>Create collection note</p>");
      createNote.libraryID = Zotero.Libraries.userLibraryID;
      await createNote.saveTx();
      createdNoteIds.push(createNote.id);
      const beforeTabs2 = new Set(tabPort.listTabs(windowId).map((tab) => tab.tabId));
      await Zotero.Notes.open(createNote.id, null, {
        title: "Group Tab smoke create collection",
        openInBackground: true,
        allowDuplicate: true,
      });
      const createTab = await waitFor(
        () => tabPort.listTabs(windowId).find((tab) => !beforeTabs2.has(tab.tabId) && tab.itemID === createNote.id) ?? null,
        4000,
      );
      assert(createTab, "create collection note tab did not open");
      const createGroup = (await deps.execute("group.create", { name: "Collection Create", bindActive: false }))
        .value as any;
      assert(
        (await deps.execute("group.bindTab", { tabId: createTab!.tabId, groupId: createGroup.id })).ok,
        "bind create group failed",
      );
      const confirmCreate = await deps.execute("collectionSync.pushGroup", { groupId: createGroup.id });
      const createValue = confirmCreate.value as any;
      assert(
        confirmCreate.ok && createValue?.needsConfirm === true && createValue.mode === "create",
        `create confirm wrong: ${JSON.stringify(createValue)}`,
      );
      assert(!collectionSync.getByGroup(createGroup.id), "link stored before confirm");
      const createdPush = await deps.execute("collectionSync.pushGroup", {
        groupId: createGroup.id,
        confirmed: true,
      });
      const pushValue = createdPush.value as any;
      assert(
        createdPush.ok && pushValue?.mode === "create" && pushValue.added === 1,
        `create push failed: ${JSON.stringify(pushValue)}`,
      );
      const newColID = pushValue.collectionID;
      const newColItems = await libraryPort.getCollectionItemIDs(newColID);
      assert(newColItems.includes(createNote.id), "new collection missing item");
      assert(collectionSync.getByGroup(createGroup.id)?.collectionID === newColID, "new link missing");

      // Cleanup: unlink, close temp tabs, delete temp group, erase collections.
      await deps.execute("collectionSync.unlink", { groupId: group.id });
      if (colTab && tabPort.listTabs(windowId).some((tab) => tab.tabId === colTab.tabId)) {
        await deps.execute("tab.close", { tabId: colTab.tabId });
      }
      if (createTab && tabPort.listTabs(windowId).some((tab) => tab.tabId === createTab.tabId)) {
        await deps.execute("tab.close", { tabId: createTab.tabId });
      }
      await deps.execute("group.delete", { groupId: createGroup.id });
      for (const cid of [colID, newColID]) {
        try {
          const collection = Zotero.Collections.get(cid);
          if (collection) {
            await collection.eraseTx();
          }
        } catch {
          // Best-effort cleanup.
        }
      }
      await delay(250);
      await deps.execute("tab.select", { tabId: tabA });
      return `linkedCol=${colID} autoAssigned=1 updatedAdded=1 createdCol=${newColID}`;
    });

    await step("ui.launcher_drag", async () => {
      const launcher = doc.getElementById("grouptab-launcher") as HTMLElement | null;
      assert(launcher, "panel launcher missing");
      // Reset to a deterministic spot: repeated smoke runs reuse the profile and
      // the launcher position is persisted, so otherwise drags could hit a bound.
      const reset = await deps.execute("ui.setLauncherPosition", {
        left: Math.max(80, Math.round(Number(win.innerWidth) * 0.65)),
        top: 80,
      });
      assert(reset.ok, "resetting launcher position failed");
      await delay(80);
      const close = await deps.execute("ui.togglePanel", { open: false });
      assert(close.ok, "closing panel for launcher drag failed");
      const visible = await waitFor(() => {
        const node = doc.getElementById("grouptab-launcher") as HTMLElement | null;
        return node && !node.hidden ? node : null;
      }, 2000);
      assert(visible, "launcher did not appear when the panel closed");
      const startRect = visible!.getBoundingClientRect();
      const startX = Math.round(startRect.left + startRect.width / 2);
      const startY = Math.round(startRect.top + startRect.height / 2);
      const dx = -70;
      const dy = 36;
      const Pointer = (win as any).PointerEvent;
      assert(Pointer, "PointerEvent unavailable");
      const firePointer = (target: EventTarget, type: string, x: number, y: number) => {
        target.dispatchEvent(
          new Pointer(type, {
            bubbles: true,
            cancelable: true,
            button: 0,
            buttons: 1,
            pointerId: 7,
            pointerType: "mouse",
            clientX: x,
            clientY: y,
          }),
        );
      };
      firePointer(visible!, "pointerdown", startX, startY);
      firePointer(win, "pointermove", startX + dx, startY + dy);
      firePointer(win, "pointerup", startX + dx, startY + dy);
      // The click synthesized after a real drag must not open the panel.
      visible!.click();
      await delay(120);
      assert(
        stateStore.peek().core.ui.panelOpen === false,
        "drag on launcher was treated as a click and opened the panel",
      );
      const saved = await waitFor(() => {
        const pos = stateStore.peek().core.ui.launcherPosition;
        return pos && Number.isFinite(pos.left) && Number.isFinite(pos.top) ? pos : null;
      }, 2500);
      assert(saved, "dragged launcher position was not persisted");
      const moved = visible!.getBoundingClientRect();
      assert(
        Math.abs(moved.left - startRect.left) > 30 && Math.abs(moved.top - startRect.top) > 15,
        `launcher did not move: ${startRect.left},${startRect.top} -> ${moved.left},${moved.top}`,
      );
      assert(
        moved.left >= 3 &&
          moved.top >= 3 &&
          moved.right <= Number(win.innerWidth) + 2 &&
          moved.bottom <= Number(win.innerHeight) + 2,
        "launcher dragged outside the viewport",
      );
      // A plain click after the drag still opens the panel.
      visible!.click();
      const reopened = await waitFor(
        () => (stateStore.peek().core.ui.panelOpen ? true : null),
        2000,
      );
      assert(reopened, "clicking the launcher after a drag did not open the panel");
      const hidden = await waitFor(() => (visible!.hidden ? true : null), 1500);
      assert(hidden, "launcher stayed visible after the panel reopened");
      const savedPos = stateStore.peek().core.ui.launcherPosition;
      assert(
        savedPos && Math.abs(savedPos.left - Math.round(moved.left)) < 2,
        "persisted launcher position does not match the dropped position",
      );
      return `moved=${Math.round(moved.left)},${Math.round(moved.top)}`;
    });

    await step("m4.public_api", async () => {
      const api = (Zotero.GroupTab as any)?.api;
      assert(api && api.apiVersion === 1, "Zotero.GroupTab.api is missing");
      const ext = api.createExtension({ id: "smoke-extension", name: "Smoke Extension" });
      ext.registerCommand({
        id: "smokeExtension.ping",
        title: "Smoke ping",
        run: () => ({ pong: true }),
      });
      assert(registry.has("commands", "smokeExtension.ping"), "extension command not registered");
      const result = await ext.execute("smokeExtension.ping", {});
      assert(result.ok && (result.value as any)?.pong === true, "extension command did not execute");
      ext.dispose();
      assert(!registry.has("commands", "smokeExtension.ping"), "extension command not disposed");
      return `apiVersion=${api.apiVersion} register+execute+dispose=ok`;
    });

    await step("m4.workspace_sync", async () => {
      const sync = services.get<any>("workspaceSync");
      assert(sync && typeof sync.syncNow === "function", "workspaceSync service missing");
      const folder = PathUtils.join(deps.baseDir, "smoke-sync");
      await sync.setFolder(folder);
      const saved = await deps.execute("workspace.save", { name: "Smoke Sync Workspace" });
      assert(saved.ok, `workspace.save failed: ${saved.error ?? "unknown"}`);
      const wsId = (saved.value as any).id as string;
      const first = await deps.execute("sync.now", {});
      assert(first.ok, `sync.now failed: ${first.error ?? "unknown"}`);
      assert((first.value as any).pushed >= 1, "sync did not push the new workspace");
      assert(
        await IOUtils.exists(PathUtils.join(folder, "workspace-sync.json")),
        "workspace-sync.json was not written",
      );
      const deleted = await deps.execute("workspace.delete", { id: wsId });
      assert(deleted.ok, "workspace.delete failed");
      const second = await deps.execute("sync.now", {});
      assert(second.ok, `second sync.now failed: ${second.error ?? "unknown"}`);
      assert((second.value as any).deleted >= 1, "sync did not push the local deletion");
      await sync.setFolder("");
      try {
        await IOUtils.remove(folder, { recursive: true, ignoreAbsent: true });
      } catch {
        // Best-effort cleanup.
      }
      return `pushed=${(first.value as any).pushed} deleted=${(second.value as any).deleted}`;
    });

    await step("collapse.solo_alt_click", async () => {
      assert(group && tabB, "missing main group or tabB");
      const tempResult = await deps.execute("group.create", {
        name: "Solo Smoke",
        bindActive: false,
      });
      assert(tempResult.ok, "solo temp group create failed");
      const temp = tempResult.value as any;
      assert((await deps.execute("group.bindTab", { tabId: tabB, groupId: temp.id })).ok, "solo bind failed");
      assert(
        (await deps.execute("group.toggleCollapse", { groupId: temp.id, collapsed: true })).ok,
        "solo temp collapse failed",
      );
      if (groups.getGroup(group.id)?.collapsed) {
        await deps.execute("group.toggleCollapse", { groupId: group.id, collapsed: false });
      }
      await delay(300);
      const chip = await waitFor(
        () =>
          doc.querySelector(
            `#grouptab-root .gt-chip[data-group-id="${temp.id}"]`,
          ) as HTMLElement | null,
        2500,
      );
      assert(chip, "solo temp group chip missing");
      // Space is not a Group Tab modifier any more, and a focused chip must not
      // toggle on Space (it is reserved for the PDF reader / page scrolling).
      chip!.dispatchEvent(
        new (win as any).KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true }),
      );
      await delay(250);
      assert(groups.getGroup(temp.id)?.collapsed, "Space keydown must not toggle the group chip");
      assert(
        !groups.getGroup(group.id)?.collapsed,
        "Space keydown must not collapse the other group",
      );
      // Alt + click expands only the target group and collapses the rest.
      chip!.dispatchEvent(
        new (win as any).MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          altKey: true,
        }),
      );
      const soloDone = await waitFor(() => {
        const target = groups.getGroup(temp.id);
        const main = groups.getGroup(group!.id);
        return target && !target.collapsed && main?.collapsed ? true : null;
      }, 3000);
      assert(soloDone, "Alt + click did not expand only the target group");

      // Cleanup: return tabB to the main group, re-expand it and delete the temp group.
      await deps.execute("group.unbindTab", { tabId: tabB, reason: "solo-smoke" });
      await deps.execute("group.bindTab", { tabId: tabB, groupId: group.id });
      await deps.execute("group.toggleCollapse", { groupId: group.id, collapsed: false });
      await deps.execute("group.delete", { groupId: temp.id });
      return "alt+click=only-target-expanded";
    });

    await step("feature.toggle", async () => {
      assert(group, "missing group");
      // Collapse once more so disabling the feature has a visible effect.
      await deps.execute("group.toggleCollapse", { groupId: group.id });
      await delay(350);
      const off = await deps.execute("feature.setEnabled", { id: "group-collapse", enabled: false });
      assert(off.ok && (off.value as { ok: boolean }).ok, "disable group-collapse failed");
      assert(!registry.has("commands", "group.toggleCollapse"), "command still registered");
      assert(!services.has("collapse"), "collapse service still provided");
      await delay(200);
      assert(!doc.getElementById(`grouptab-visibility-${windowId}`), "visibility style not cleared");
      const on = await deps.execute("feature.setEnabled", { id: "group-collapse", enabled: true });
      assert(on.ok && (on.value as { ok: boolean }).ok, "enable group-collapse failed");
      assert(registry.has("commands", "group.toggleCollapse"), "command not re-registered");
      await delay(300);
      const style = doc.getElementById(`grouptab-visibility-${windowId}`);
      assert(style, "collapsed style not re-applied after re-enable");
      await deps.execute("group.toggleCollapse", { groupId: group.id, collapsed: false });
      await delay(250);
      return "disabled+re-enabled";
    });

    await step("diagnostics.export", async () => {
      const result = await deps.execute("diagnostics.export", {});
      assert(result.ok, `export failed: ${result.error ?? "unknown"}`);
      diagPath = (result.value as { path: string }).path;
      const exists = await IOUtils.exists(diagPath);
      assert(exists, "diagnostics file missing");
      const text = await IOUtils.readUTF8(diagPath);
      const parsed = JSON.parse(text);
      assert(parsed.environment && parsed.features && parsed.state, "bundle incomplete");
      assert(
        parsed.features.some((feature: any) => feature.id === "group-collapse"),
        "feature list missing",
      );
      return diagPath!.slice(diagPath!.lastIndexOf("diagnostics"));
    });

    await step("state.persist", async () => {
      await stateStore.flush();
      const statePath = PathUtils.join(deps.baseDir, "state.json");
      assert(await IOUtils.exists(statePath), "state.json missing");
      const parsed = JSON.parse(await IOUtils.readUTF8(statePath));
      assert(parsed.schemaVersion === 1, "unexpected schema version");
      assert(group && parsed.core?.groups?.[group.id], "group not persisted");
      return `revision=${parsed.revision}`;
    });

    await step("cleanup", async () => {
      if (group) {
        await deps.execute("group.unlock", { groupId: group.id });
        const view = groups.getWindowSnapshot(windowId).groups.find((item) => item.group.id === group!.id);
        if (view) {
          await deps.execute("group.delete", { groupId: group.id });
        }
      }
      const liveIds = tabPort.listTabs(windowId).map((tab) => tab.tabId);
      for (const tabId of [tabA, tabB]) {
        if (tabId && liveIds.includes(tabId)) {
          await deps.execute("tab.close", { tabId });
        }
      }
      for (const noteId of createdNoteIds) {
        await deps.execute("reading.remove", { itemID: noteId });
        try {
          const item = Zotero.Items.get(noteId);
          if (item) {
            await item.eraseTx();
          }
        } catch {
          // Cleanup is best-effort.
        }
      }
      await deps.execute("recovery.clearHistory", {});
      await stateStore.flush();
      return `notes=${createdNoteIds.length}`;
    });
  } catch (error) {
    steps.push({
      name: "smoke.crash",
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  report.passed = steps.length > 0 && steps.every((item) => item.ok);
  report.finishedAt = new Date().toISOString();

  try {
    await IOUtils.makeDirectory(deps.baseDir, { createAncestors: true, ignoreExisting: true });
    const target = PathUtils.join(deps.baseDir, "m1-selftest.json");
    await IOUtils.writeUTF8(target, `${JSON.stringify(report, null, 2)}\n`);
    logger.info("smoke.written", "M1 self-test report written", {
      passed: report.passed,
      steps: steps.length,
      failed: steps.filter((item) => !item.ok).map((item) => item.name),
    });
  } catch (error) {
    logger.error("smoke.write_failed", String(error));
  }

  let quitAfter = false;
  try {
    quitAfter = Zotero.Prefs.get("extensions.grouptab.m1.selfTestQuit", true) === true;
  } catch {
    quitAfter = false;
  }
  if (quitAfter) {
    await delay(400);
    try {
      deps.quit();
    } catch (error) {
      logger.error("smoke.quit_failed", String(error));
    }
  }
}
