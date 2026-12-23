import { isLogLevel, Logger, type LogLevel, type ScopedLogger } from "../kernel/logger";
import { buildProbeReport } from "./probe";
import {
  M0_SELFTEST_ID,
  makeSelfTestMarker,
  readSelfTestMarker,
  sessionContainsMarker,
} from "./selftest";

export interface StartupOptions {
  id: string;
  version: string;
  rootURI: string;
  reason?: number;
}

interface MountedWindow {
  badge: HTMLElement;
  onClick: (event: Event) => void;
}

const BADGE_ID = "grouptab-m0-badge";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class M0Runtime {
  private options: StartupOptions | undefined;
  private logger: Logger | undefined;
  private log: ScopedLogger | undefined;
  private baseDir = "";
  private logDir = "";
  private started = false;
  private shuttingDown = false;
  private probeInFlight = false;
  private selfTestStarted = false;
  private readonly windows = new Map<Window, MountedWindow>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  async startup(options: StartupOptions): Promise<void> {
    this.options = options;
    try {
      this.baseDir = this.resolveBaseDir();
      this.logDir = PathUtils.join(this.baseDir, "logs");
      const zoteroVersion = String(Zotero.version ?? "unknown");
      const platformVersion = String(Services.appinfo?.platformVersion ?? "unknown");
      const prefLevel = Zotero.Prefs.get("extensions.grouptab.logLevel", true);
      const level: LogLevel = isLogLevel(prefLevel) ? prefLevel : "info";

      this.logger = new Logger({
        baseDir: this.baseDir,
        logDir: this.logDir,
        level,
        pluginVersion: options.version,
        zoteroVersion,
      });
      this.log = this.logger.child("m0");
      this.log.info("app.start", "Group Tab M0 starting", {
        pluginID: options.id,
        pluginVersion: options.version,
        zoteroVersion,
        platformVersion,
        dataDir: this.baseDir,
        reason: options.reason ?? null,
      });

      try {
        await Zotero.initializationPromise;
      } catch (error) {
        this.log.warn("app.init_wait_failed", String(error));
      }
      if (this.shuttingDown) {
        return;
      }
      try {
        await Zotero.uiReadyPromise;
      } catch {
        // uiReadyPromise is best-effort; the window hooks still fire.
      }
      if (this.shuttingDown) {
        return;
      }

      this.started = true;
      this.log.info("app.ready", "Group Tab M0 ready");

      const windows: Window[] = Zotero.getMainWindows?.() ?? [];
      for (const win of windows) {
        this.onMainWindowLoad(win);
      }
    } catch (error) {
      try {
        Zotero.debug(`Group Tab M0 startup error: ${String(error)}`);
        Components.utils.reportError(error);
      } catch {
        // Ignore reporting failures.
      }
    }
  }

  onMainWindowLoad(win: Window): void {
    if (!this.started || this.shuttingDown || !this.log) {
      return;
    }
    if (this.windows.has(win)) {
      return;
    }
    try {
      const badge = this.mountBadge(win);
      if (badge) {
        this.windows.set(win, badge);
      }
      this.log.info("window.loaded", "Main window mounted", {
        windowID: win.Zotero_Tabs?.windowID ?? null,
      });
      this.scheduleProbe(win, "auto", 1200);
      this.scheduleSelfTest(win, 1800);
    } catch (error) {
      this.log.error("window.mount_failed", String(error));
    }
  }

  onMainWindowUnload(win: Window): void {
    const mounted = this.windows.get(win);
    if (!mounted) {
      return;
    }
    try {
      mounted.badge.removeEventListener("click", mounted.onClick);
      mounted.badge.remove();
    } catch {
      // Window is already going away.
    }
    this.windows.delete(win);
    this.log?.info("window.unloaded", "Main window unmounted", {
      windowID: win.Zotero_Tabs?.windowID ?? null,
    });
  }

  shutdown(reason?: number): void {
    if (this.shuttingDown) {
      return;
    }
    this.shuttingDown = true;
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();

    for (const win of [...this.windows.keys()]) {
      this.onMainWindowUnload(win);
    }
    this.log?.info("app.shutdown", "Group Tab M0 shutting down", { reason: reason ?? null });
    const logger = this.logger;
    this.logger = undefined;
    this.log = undefined;
    if (logger) {
      void logger.flush();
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

  private scheduleProbe(win: Window, reason: "auto" | "manual", delayMs: number): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      void this.runProbe(win, reason);
    }, delayMs);
    this.timers.add(timer);
  }

  private scheduleSelfTest(win: Window, delayMs: number): void {
    let enabled = false;
    try {
      enabled = Zotero.Prefs.get("extensions.grouptab.m0.selfTest", true) === true;
    } catch {
      enabled = false;
    }
    if (!enabled || this.selfTestStarted) {
      return;
    }
    this.selfTestStarted = true;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      void this.runSelfTest(win);
    }, delayMs);
    this.timers.add(timer);
  }

  /**
   * Opt-in isolated-profile self-test (pref extensions.grouptab.m0.selfTest).
   * Never runs for normal users. Verifies tab.data persistence through a real
   * session save/restart and CSS-based hiding of a React-rendered tab node.
   */
  private async runSelfTest(win: Window): Promise<void> {
    if (!this.log || this.shuttingDown) {
      return;
    }
    const tabApi = win.Zotero_Tabs;
    const doc = win.document;
    const result: Record<string, any> = {
      kind: "grouptab-m0-selftest",
      formatVersion: 1,
      generatedAt: new Date().toISOString(),
      environment: {
        zoteroVersion: String(Zotero.version ?? "unknown"),
        platformVersion: String(Services.appinfo?.platformVersion ?? "unknown"),
        dataDir: this.baseDir,
      },
      persistence: null,
      hideTest: null,
    };

    // 1. tab.data persistence: write marker, force session save, verify file.
    try {
      const previous = readSelfTestMarker(tabApi);
      const marker = makeSelfTestMarker(previous);
      tabApi.setTabData("zotero-pane", { groupTab: marker });
      const readBack = tabApi.getTabInfo?.("zotero-pane")?.data?.groupTab ?? null;
      await Zotero.Session.save();

      let sessionFile = "";
      let sessionHasMarker = false;
      try {
        const profileDir =
          Zotero.Profile?.dir ??
          Services.dirsvc.get("ProfD", Components.interfaces.nsIFile).path;
        sessionFile = PathUtils.join(profileDir, "session.json");
        const session = JSON.parse(await IOUtils.readUTF8(sessionFile));
        sessionHasMarker = sessionContainsMarker(session);
      } catch (error) {
        result.persistenceReadError = String(error);
      }

      result.persistence = {
        supported: typeof tabApi.setTabData === "function",
        previousMarkerPresent: previous.present,
        previousLaunchCount: previous.present ? previous.launchCount : 0,
        launchCount: marker.launchCount,
        persistedFromPreviousRun: previous.present,
        readBackMatches:
          readBack?.selftestId === M0_SELFTEST_ID && readBack?.launchCount === marker.launchCount,
        sessionFile: sessionFile ? "<profile-dir>/session.json" : null,
        sessionHasMarker,
      };
    } catch (error) {
      result.persistence = { error: String(error) };
    }

    // 2. CSS hiding of a React-rendered tab node, including after re-render.
    let tempTabID: string | null = null;
    try {
      const temp = tabApi.add({
        type: "library",
        title: "Group Tab M0 Hide Test",
        data: { icon: "document" },
        select: false,
      });
      tempTabID = temp.id;
      await delay(160);

      const findNode = (): HTMLElement | null =>
        (Array.from(doc.querySelectorAll(".tabs-wrapper .tab[data-id]")).find(
          (element) => element.getAttribute("data-id") === tempTabID,
        ) as HTMLElement | undefined) ?? null;

      const node = findNode();
      const dataIdPresent = Boolean(node);
      const style = doc.createElement("style");
      style.id = "grouptab-m0-selftest-style";
      style.textContent = `.tabs-wrapper .tab[data-id="${tempTabID}"] { display: none !important; }`;
      (doc.head ?? doc.documentElement).appendChild(style);
      await delay(60);

      const hiddenDisplay = node ? win.getComputedStyle(node).display : null;
      const hiddenWidth = node ? Math.round(node.getBoundingClientRect().width) : null;

      // Force a React re-render via rename (calls _update -> setTabs).
      try {
        await tabApi.rename(tempTabID, "Group Tab M0 Hide Test Renamed");
      } catch {
        // rename is best-effort here; _update below still triggers a render.
        try {
          tabApi._update?.();
        } catch {
          // Ignore.
        }
      }
      await delay(140);
      const nodeAfter = findNode();
      const afterDisplay = nodeAfter ? win.getComputedStyle(nodeAfter).display : null;
      const afterWidth = nodeAfter ? Math.round(nodeAfter.getBoundingClientRect().width) : null;

      style.remove();
      await delay(60);
      const restoredDisplay = nodeAfter ? win.getComputedStyle(nodeAfter).display : null;
      const restoredWidth = nodeAfter ? Math.round(nodeAfter.getBoundingClientRect().width) : null;

      result.hideTest = {
        attempted: true,
        dataIdPresent,
        hiddenDisplay,
        hiddenWidth,
        afterRerenderDisplay: afterDisplay,
        afterRerenderWidth: afterWidth,
        nodeReplacedOnRerender: Boolean(node && nodeAfter && node !== nodeAfter),
        styleSurvivedRerender: afterDisplay === "none" && afterWidth === 0,
        restoredDisplay,
        restoredWidth,
        restoredAfterStyleRemoved:
          restoredDisplay !== null && restoredDisplay !== "none" && (restoredWidth ?? 0) > 0,
      };
    } catch (error) {
      result.hideTest = { attempted: true, error: String(error) };
    } finally {
      if (tempTabID) {
        try {
          tabApi.close(tempTabID);
        } catch {
          // Ignore cleanup failures.
        }
        await delay(140);
        try {
          await Zotero.Session.save();
        } catch {
          // Ignore.
        }
      }
    }

    result.hideTest = result.hideTest ?? { attempted: false };
    if (result.hideTest && result.hideTest.attempted) {
      result.hideTest.cleanupTabCount = tabApi.numTabs ?? null;
    }

    // 3. Badge: visible, click refreshes the probe, removed on window unload.
    try {
      const badge = doc.getElementById(BADGE_ID) as HTMLElement | null;
      if (badge) {
        const rect = badge.getBoundingClientRect();
        const badgeStyle = win.getComputedStyle(badge);
        const MouseEventCtor = (win as unknown as { MouseEvent: typeof MouseEvent }).MouseEvent;
        badge.dispatchEvent(new MouseEventCtor("click", { bubbles: true, cancelable: true }));
        const probePath = PathUtils.join(this.baseDir, "m0-probe.json");
        let clickUpdatedProbe = false;
        for (let attempt = 0; attempt < 25; attempt += 1) {
          await delay(100);
          try {
            const report = JSON.parse(await IOUtils.readUTF8(probePath));
            if (report?.reason === "manual") {
              clickUpdatedProbe = true;
              break;
            }
          } catch {
            // Probe file may not be readable yet; retry.
          }
        }
        const presentBeforeUnload = Boolean(doc.getElementById(BADGE_ID));
        this.onMainWindowUnload(win);
        await delay(60);
        result.badgeTest = {
          present: true,
          visible: rect.width > 0 && rect.height > 0 && badgeStyle.display !== "none",
          rect: {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
          clickUpdatedProbe,
          presentBeforeUnload,
          removedAfterUnload: !doc.getElementById(BADGE_ID),
        };
      } else {
        result.badgeTest = { present: false };
      }
    } catch (error) {
      result.badgeTest = { present: null, error: String(error) };
    }

    try {
      await IOUtils.makeDirectory(this.baseDir, { createAncestors: true, ignoreExisting: true });
      const target = PathUtils.join(this.baseDir, "m0-selftest.json");
      await IOUtils.writeUTF8(target, `${JSON.stringify(result, null, 2)}\n`);
      this.log.info("m0.selftest.written", "M0 self-test report written", {
        target,
        persistedFromPreviousRun: result.persistence?.persistedFromPreviousRun ?? null,
        sessionHasMarker: result.persistence?.sessionHasMarker ?? null,
        dataIdPresent: result.hideTest?.dataIdPresent ?? null,
        styleSurvivedRerender: result.hideTest?.styleSurvivedRerender ?? null,
        restoredAfterStyleRemoved: result.hideTest?.restoredAfterStyleRemoved ?? null,
        badgeVisible: result.badgeTest?.visible ?? null,
        badgeClickUpdatedProbe: result.badgeTest?.clickUpdatedProbe ?? null,
        badgeRemovedAfterUnload: result.badgeTest?.removedAfterUnload ?? null,
      });
      await this.logger?.flush();

      let quitAfter = false;
      try {
        quitAfter = Zotero.Prefs.get("extensions.grouptab.m0.selfTestQuit", true) === true;
      } catch {
        quitAfter = false;
      }
      if (quitAfter) {
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          try {
            Services.startup.quit(Components.interfaces.nsIAppStartup.eAttemptQuit);
          } catch (error) {
            try {
              Zotero.debug(`Group Tab M0 self-test quit failed: ${String(error)}`);
            } catch {
              // Ignore.
            }
          }
        }, 300);
        this.timers.add(timer);
      }
    } catch (error) {
      this.log.error("m0.selftest.failed", String(error));
    }
  }

  private mountBadge(win: Window): MountedWindow | null {
    let showBadge = true;
    try {
      showBadge = Zotero.Prefs.get("extensions.grouptab.m0.showBadge", true) !== false;
    } catch {
      showBadge = true;
    }
    if (!showBadge || !win.document?.documentElement) {
      return null;
    }

    win.document.getElementById(BADGE_ID)?.remove();
    const badge = win.document.createElement("div");
    badge.id = BADGE_ID;
    badge.textContent = "Group Tab M0";
    badge.title = "Group Tab M0 technical probe: click to export the probe report";
    badge.style.cssText = [
      "position:fixed",
      "right:14px",
      "bottom:14px",
      "z-index:2147483647",
      "padding:4px 9px",
      "border-radius:6px",
      "background:#2563eb",
      "color:#ffffff",
      "font:500 11px/1.4 system-ui,sans-serif",
      "cursor:pointer",
      "opacity:0.85",
      "user-select:none",
    ].join(";");

    const onClick = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.probeInFlight) {
        return;
      }
    badge.textContent = "Probing…";
      void this.runProbe(win, "manual").then((ok) => {
        if (!badge.isConnected) {
          return;
        }
    badge.textContent = ok ? "Probe exported ✓" : "Probe failed; see logs";
        const resetTimer = setTimeout(() => {
          this.timers.delete(resetTimer);
          if (badge.isConnected) {
            badge.textContent = "Group Tab M0";
          }
        }, 2600);
        this.timers.add(resetTimer);
      });
    };
    badge.addEventListener("click", onClick);
    win.document.documentElement.appendChild(badge);
    return { badge, onClick };
  }

  private async runProbe(win: Window, reason: "auto" | "manual"): Promise<boolean> {
    if (this.probeInFlight || !this.log) {
      return false;
    }
    this.probeInFlight = true;
    try {
      const report = buildProbeReport(win, {
        pluginVersion: this.options?.version ?? "unknown",
        zoteroVersion: String(Zotero.version ?? "unknown"),
        platformVersion: String(Services.appinfo?.platformVersion ?? "unknown"),
        dataDir: this.baseDir,
        reason,
      });
      await IOUtils.makeDirectory(this.baseDir, { createAncestors: true, ignoreExisting: true });
      const target = PathUtils.join(this.baseDir, "m0-probe.json");
      await IOUtils.writeUTF8(target, `${JSON.stringify(report, null, 2)}\n`);

      const windowInfo = report.window as Record<string, any> | null;
      this.log.info("m0.probe.written", "M0 probe report written", {
        reason,
        target,
        tabApiAvailable: windowInfo?.tabApi?.available ?? false,
        numTabs: windowInfo?.tabApi?.numTabs ?? null,
        privateTabsCount: windowInfo?.tabApi?.privateTabsCount ?? null,
        domContainerFound: Boolean(windowInfo?.dom?.container),
        tabNodeCount: windowInfo?.dom?.tabNodeCount ?? null,
        hasStableTabAttribute: windowInfo?.dom?.hasStableTabAttribute ?? null,
        stateCount: windowInfo?.tabApi?.stateCount ?? null,
      });
      return true;
    } catch (error) {
      this.log.error("m0.probe.failed", String(error));
      return false;
    } finally {
      this.probeInFlight = false;
    }
  }
}
