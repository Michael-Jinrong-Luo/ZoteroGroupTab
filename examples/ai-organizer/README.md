# AI Organizer — third-party reference extension (Group Tab M4)

This is a **standalone example plugin**, not bundled in the Group Tab XPI. It demonstrates the M4 stable extension surface:

- waits for `Zotero.GroupTab.api` (it may load before Group Tab finishes starting);
- creates a scoped extension with `api.createExtension({ id, name, version })`;
- registers a palette command and a `hub.panels` slot through that extension;
- reads group snapshots and executes Group Tab commands only through the public API;
- disposes all its contributions on shutdown.

It does **not** import any Group Tab source file and does not depend on feature internals.

## Behaviour

1. **Offline heuristic** (default): clicking *Analyze groups* or running `AI Organizer: analyze group names` from the command palette builds name suggestions from the words in member tab titles. No network, no key.
2. **Optional LLM suggestions**: if both `extensions.aiOrganizer.endpoint` and `extensions.aiOrganizer.apiKey` are set in the Zotero profile, the extension sends one `fetch` request to that OpenAI-compatible chat-completions endpoint. The prompt asks for JSON `[{ "groupId", "name" }]`. If the request fails it falls back to offline suggestions and shows the error in the panel.
3. Click *Apply name* in the hub panel to call the core `group.rename` command. Nothing is renamed without an explicit click.

No API key is bundled. The key is read from a Zotero preference (plain profile storage); use a dedicated key with a spending limit. Leaving the endpoint empty means the plugin never makes a network request.

## Preferences (optional, for LLM mode)

Set these in the Zotero Config Editor (or via your own bootstrap script):

| Preference | Value |
| --- | --- |
| `extensions.aiOrganizer.endpoint` | OpenAI-compatible `/v1/chat/completions` URL |
| `extensions.aiOrganizer.apiKey` | your own key |
| `extensions.aiOrganizer.model` | model id (default `gpt-4o-mini`) |

The endpoint may be any compatible service. The request shape is standard chat completions; if your provider requires a different response format, adapt `llmSuggest()` in `content/ai-organizer.js`.

## Package and install

From this directory, zip the files so `manifest.json` is at the ZIP root, rename to `.xpi`, and install through Zotero's *Tools → Plugins*:

```powershell
Compress-Archive -Path manifest.json,bootstrap.js,prefs.js,content -DestinationPath dist/ai-organizer.xpi -Force
```

Then restart Zotero. Open Group Tab's tools hub (the grid icon) and look for the **AI Organizer** tab, or use the command palette.

## Public API used

```js
const ext = Zotero.GroupTab.api.createExtension({ id: "ai-organizer", name: "AI Organizer" });
ext.registerCommand({ id: "aiOrganizer.analyze", title: "AI Organizer: analyze group names", palette: true,
  run: async (_args, ctx) => { /* ctx.windowId, ctx.execute, ctx.toast */ } });
ext.registerSlot({ id: "ai-organizer.slot.panel", slot: "hub.panels", title: "AI Organizer", icon: "wand",
  priority: 26, render: (ctx) => /* HTMLElement */ });
ext.getWindowIds();
ext.getSnapshot(windowId);
await ext.execute("group.rename", { groupId, name }, windowId);
ext.dispose();
```

See `docs/m4-public-api.md` in the main repository for the complete stable surface and lifecycle rules.
