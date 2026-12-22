var GroupTab;

function gtReportError(where, error) {
  try {
    Zotero.debug("Group Tab [" + where + "]: " + (error && error.stack ? error.stack : error));
  } catch (_) {}
  try {
    Components.utils.reportError(error);
  } catch (_) {}
}

function startup(data, reason) {
  try {
    Services.scriptloader.loadSubScript(
      data.rootURI + "content/index.js",
      { Zotero, Services, rootURI: data.rootURI, pluginID: data.id, version: data.version }
    );
    GroupTab = Zotero.GroupTab;
    if (!GroupTab) {
      throw new Error("content/index.js did not expose Zotero.GroupTab");
    }
    GroupTab.startup({
      id: data.id,
      version: data.version,
      rootURI: data.rootURI,
      reason: reason,
    });
  } catch (error) {
    gtReportError("startup", error);
  }
}

function shutdown(data, reason) {
  try {
    if (GroupTab) {
      GroupTab.shutdown(reason);
    }
  } catch (error) {
    gtReportError("shutdown", error);
  } finally {
    GroupTab = undefined;
    try {
      delete Zotero.GroupTab;
    } catch (_) {}
  }
}

function onMainWindowLoad({ window }) {
  try {
    if (GroupTab) {
      GroupTab.onMainWindowLoad(window);
    }
  } catch (error) {
    gtReportError("onMainWindowLoad", error);
  }
}

function onMainWindowUnload({ window }) {
  try {
    if (GroupTab) {
      GroupTab.onMainWindowUnload(window);
    }
  } catch (error) {
    gtReportError("onMainWindowUnload", error);
  }
}

function install() {}

function uninstall() {}
