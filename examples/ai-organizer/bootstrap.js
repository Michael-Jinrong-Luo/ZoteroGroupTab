var AIOrganizerExample;

function startup(data) {
  try {
    Services.scriptloader.loadSubScript(
      data.rootURI + "content/ai-organizer.js",
      { Zotero, Services, rootURI: data.rootURI }
    );
    AIOrganizerExample = Zotero.AIOrganizerExample;
    AIOrganizerExample.startup();
  } catch (error) {
    Zotero.debug("AI Organizer example startup error: " + (error && error.stack ? error.stack : error));
  }
}

function shutdown() {
  try {
    if (AIOrganizerExample) {
      AIOrganizerExample.shutdown();
    }
  } catch (_) {}
  AIOrganizerExample = undefined;
  try {
    delete Zotero.AIOrganizerExample;
  } catch (_) {}
}

function install() {}
function uninstall() {}
function onMainWindowLoad() {}
function onMainWindowUnload() {}
