import type { FeatureContext, FeatureModule } from "../../kernel/contracts";
import type { PreferencesBridge } from "../../kernel/preferences-bridge";
import type { AppInfo } from "../diagnostics";
import type { ZoteroPreferencePaneAdapter } from "../../infrastructure/zotero/zotero-preference-pane";
import { BRAND_ICON_DATA_URL } from "../../ui/brand";
import { PANE_MARKUP, PANE_SCRIPT, PANE_STYLES } from "virtual:pane-assets";

export const PREFERENCES_PANE_ID = "group-tab-prefs";

/**
 * Inline the pane assets as data: URLs. Zotero resolves every pane URI with
 * `new URL(uri, rootURI)`, so data: URLs pass through untouched and the pane
 * no longer depends on extra files being readable from the plugin archive.
 */
function dataUrl(mime: string, text: string): string {
  return `data:${mime};charset=utf-8,${encodeURIComponent(text)}`;
}

/**
 * Registers the Group Tab pane in Zotero's Settings window. All configuration
 * (sidebar layout, hover preview, module switches and per-module settings)
 * lives there; the sidebar stays focused on tabs and groups.
 */
export const settingsPaneFeature: FeatureModule = {
  id: "settings-pane",
  name: "Settings Pane",
  version: "0.1.0",
  protected: true,
  enabledByDefault: true,
  setup(ctx: FeatureContext) {
    const adapter = ctx.services.tryGet<ZoteroPreferencePaneAdapter>("preferencePane");
    const appInfo = ctx.services.tryGet<AppInfo>("appInfo");
    const bridge = ctx.services.tryGet<PreferencesBridge>("preferences");
    if (!adapter || !appInfo || !bridge || !adapter.available()) {
      ctx.logger.warn(
        "prefs.pane_unavailable",
        "Zotero.PreferencePanes is unavailable; Settings pane not registered",
      );
      return;
    }
    let paneId: string | undefined;
    let disposed = false;
    void (async () => {
      const id = await adapter.register({
        id: PREFERENCES_PANE_ID,
        pluginID: appInfo.id,
        label: ctx.l10n.t("grouptab-settings-pane-title"),
        image: BRAND_ICON_DATA_URL,
        src: dataUrl("application/xml", PANE_MARKUP),
        scripts: [dataUrl("application/javascript", PANE_SCRIPT)],
        stylesheets: [dataUrl("text/css", PANE_STYLES)],
      });
      if (disposed) {
        if (id) {
          adapter.unregister(id);
        }
        return;
      }
      paneId = id;
      if (id) {
        ctx.logger.info("feature.setup", "settings-pane registered", { paneId: id });
      } else {
        ctx.logger.warn("prefs.pane_register_failed", "Settings pane registration failed");
      }
    })();
    ctx.disposables.addFn(() => {
      disposed = true;
      if (paneId) {
        adapter.unregister(paneId);
        ctx.logger.info("prefs.pane_unregistered", "Settings pane unregistered", {
          paneId,
        });
        paneId = undefined;
      }
    });
  },
};
