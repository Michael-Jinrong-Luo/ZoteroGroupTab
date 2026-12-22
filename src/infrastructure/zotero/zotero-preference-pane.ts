export interface PreferencePaneOptions {
  id: string;
  pluginID: string;
  label: string;
  src: string;
  image?: string;
  scripts?: string[];
  stylesheets?: string[];
  helpURL?: string;
}

/**
 * Thin wrapper around Zotero.PreferencePanes (Zotero 7+). Feature modules can
 * register their own Settings panes through the `preferencePane` service
 * without touching the kernel; unregistering is always explicit so disabling
 * a feature removes its pane cleanly.
 */
export class ZoteroPreferencePaneAdapter {
  available(): boolean {
    try {
      return typeof (Zotero as any).PreferencePanes?.register === "function";
    } catch {
      return false;
    }
  }

  async register(options: PreferencePaneOptions): Promise<string | undefined> {
    if (!this.available()) {
      return undefined;
    }
    try {
      const id = await (Zotero as any).PreferencePanes.register(options);
      return typeof id === "string" ? id : undefined;
    } catch (error) {
      try {
        Zotero.debug(`Group Tab preference pane registration failed: ${String(error)}`);
      } catch {
        // Ignore debug failures.
      }
      return undefined;
    }
  }

  unregister(id: string): void {
    try {
      (Zotero as any).PreferencePanes?.unregister?.(id);
    } catch {
      // Ignore.
    }
  }
}
