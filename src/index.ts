import { GroupTabApp } from "./app/kernel";

let app: GroupTabApp | undefined;

const groupTab = {
  startup(options: { id: string; version: string; rootURI: string; reason?: number }): void {
    if (app) {
      app.shutdown(-1);
    }
    app = new GroupTabApp();
    void app.startup(options).catch((error) => {
      try {
        Zotero.debug(`Group Tab startup error: ${String(error)}`);
      } catch {
        // Ignore.
      }
    });
  },

  shutdown(reason?: number): void {
    app?.shutdown(reason);
    app = undefined;
  },

  onMainWindowLoad(win: Window): void {
    app?.onMainWindowLoad(win);
  },

  onMainWindowUnload(win: Window): void {
    app?.onMainWindowUnload(win);
  },

  /**
   * Bridge used by the Zotero Settings pane script. Exposed on the global
   * object only while Group Tab is running.
   */
  get preferences() {
    return app?.getPreferencesBridge();
  },

  /**
   * Stable third-party extension API. See docs/m4-public-api.md and
   * examples/ai-organizer for a plugin that only uses this surface.
   */
  get api() {
    return app?.getPublicApi();
  },
};

(Zotero as any).GroupTab = groupTab;
