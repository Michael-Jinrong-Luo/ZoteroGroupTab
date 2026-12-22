/*
 * AI Organizer — third-party reference extension for Group Tab.
 *
 * It only talks to Group Tab through the stable `Zotero.GroupTab.api`
 * (commands, hub panel slot, snapshots). No Group Tab internals are imported.
 * Network access is opt-in: leave the endpoint empty (default) and the
 * extension stays entirely offline. An API key is never bundled; when used it
 * comes from a user preference stored in the Zotero profile.
 */
(function () {
  "use strict";

  const PREF_ENDPOINT = "extensions.aiOrganizer.endpoint";
  const PREF_API_KEY = "extensions.aiOrganizer.apiKey";
  const PREF_MODEL = "extensions.aiOrganizer.model";

  let api = null;
  let ext = null;
  let retryTimer = null;
  let attempts = 0;
  let suggestions = [];
  let mode = "idle";
  let lastError = "";
  let busy = false;

  function prefs(key) {
    try {
      return String(Zotero.Prefs.get(key, true) || "").trim();
    } catch (_) {
      return "";
    }
  }

  function currentWindowId(windowId) {
    if (windowId) {
      return windowId;
    }
    const ids = api.getWindowIds();
    return ids.length ? ids[0] : null;
  }

  function collectGroups(windowId) {
    const wid = currentWindowId(windowId);
    const snapshot = wid ? api.getSnapshot(wid) : null;
    if (!snapshot) {
      return { windowId: wid, groups: [] };
    }
    return {
      windowId: wid,
      groups: snapshot.groups.map(function (view) {
        return {
          id: view.group.id,
          name: view.group.name,
          members: view.members.map(function (binding) {
            return binding.descriptor.title;
          }),
        };
      }),
    };
  }

  const STOP_WORDS = new Set([
    "the", "and", "for", "with", "from", "into", "that", "this", "using", "based",
    "study", "research", "analysis", "review", "effects", "effect", "toward", "towards",
    "among", "between", "their", "its", "are", "was", "were", "how", "what", "why",
    "a", "an", "of", "in", "on", "to", "by", "or", "as", "at", "is",
  ]);

  function offlineName(group) {
    const counts = new Map();
    for (const title of group.members) {
      const words = String(title || "")
        .split(/[^\p{L}\p{N}]+/u)
        .filter(function (word) {
          return word.length > 2 && !STOP_WORDS.has(word.toLowerCase());
        });
      for (const word of words) {
        const key = word.toLowerCase();
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    const ranked = [...counts.entries()].sort(function (a, b) {
      return b[1] - a[1] || b[0].length - a[0].length;
    });
    const words = ranked.slice(0, 3).map(function (entry) {
      const word = entry[0];
      return word.charAt(0).toUpperCase() + word.slice(1);
    });
    let candidate = words.join(" ") || (group.members[0] || "Untitled").slice(0, 38);
    if (candidate.toLowerCase() === String(group.name || "").toLowerCase()) {
      candidate = candidate + " review";
    }
    return candidate;
  }

  async function llmSuggest(groups) {
    const endpoint = prefs(PREF_ENDPOINT);
    const apiKey = prefs(PREF_API_KEY);
    if (!endpoint || !apiKey) {
      return null;
    }
    const model = prefs(PREF_MODEL) || "gpt-4o-mini";
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + apiKey,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          {
            role: "system",
            content:
              "You name Zotero tab groups. Reply with JSON only: an array of objects " +
              '{"groupId": string, "name": string}. Names must be concise (2-6 words) ' +
              "and in the language of the tab titles. Only use the supplied group ids.",
          },
          {
            role: "user",
            content: JSON.stringify({
              groups: groups.map(function (group) {
                return { groupId: group.id, currentName: group.name, tabTitles: group.members };
              }),
            }),
          },
        ],
      }),
    });
    if (!response.ok) {
      throw new Error("HTTP " + response.status);
    }
    const json = await response.json();
    let content = "";
    try {
      content = json.choices[0].message.content;
    } catch (_) {
      content = json.output_text || "";
    }
    if (Array.isArray(content)) {
      content = content.map(function (item) { return item.text || ""; }).join("");
    }
    content = String(content)
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "");
    const parsed = JSON.parse(content);
    if (!Array.isArray(parsed)) {
      throw new Error("Expected a JSON array");
    }
    return parsed
      .filter(function (item) {
        return item && typeof item.groupId === "string" &&
          typeof item.name === "string" && item.name.trim();
      })
      .map(function (item) {
        return { groupId: item.groupId, name: item.name.trim(), reason: "LLM suggestion" };
      });
  }

  async function analyze(windowId) {
    if (busy) {
      return;
    }
    busy = true;
    lastError = "";
    try {
      const collected = collectGroups(windowId);
      if (!collected.groups.length) {
        suggestions = [];
        mode = "none";
        lastError = "No groups in this window.";
        return;
      }
      let result = null;
      let used = "offline";
      if (prefs(PREF_ENDPOINT) && prefs(PREF_API_KEY)) {
        try {
          result = await llmSuggest(collected.groups);
          if (result) {
            used = "llm";
          }
        } catch (error) {
          lastError = "LLM request failed: " + String(error && error.message ? error.message : error) +
            " — showing offline suggestions.";
        }
      }
      if (!result) {
        result = collected.groups.map(function (group) {
          return { groupId: group.id, name: offlineName(group), reason: "offline heuristic" };
        });
      }
      const byId = new Map(collected.groups.map(function (group) { return [group.id, group]; }));
      suggestions = result
        .filter(function (item) { return byId.has(item.groupId); })
        .map(function (item) {
          const group = byId.get(item.groupId);
          return {
            groupId: item.groupId,
            currentName: group.name,
            name: item.name,
            reason: item.reason || "suggestion",
          };
        });
      mode = used;
    } finally {
      busy = false;
    }
  }

  function el(doc, tag, className, text) {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  }

  function button(doc, label, onClick) {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "gt-btn";
    btn.textContent = label;
    btn.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      onClick();
    });
    return btn;
  }

  function renderPanel(ctx) {
    const doc = ctx.document;
    const details = doc.createElement("details");
    details.className = "gt-details gt-ai-organizer";
    details.open = true;

    const summary = doc.createElement("summary");
    summary.appendChild(el(doc, "span", "gt-summary-label", "AI Organizer"));
    summary.appendChild(el(doc, "span", "gt-section-count", String(suggestions.length)));
    details.appendChild(summary);

    const body = el(doc, "div", "gt-details-body");
    body.appendChild(
      el(
        doc,
        "div",
        "gt-modal-message",
        "Reference extension built only on Zotero.GroupTab.api. Offline by default; " +
          "LLM suggestions are used only after you set the endpoint and key preferences."
      )
    );

    const toolbar = el(doc, "div", "gt-section-actions");
    toolbar.appendChild(
      button(doc, "Analyze groups", function () {
        void ext.execute("aiOrganizer.analyze", {}, ctx.windowId).then(function () {
          ctx.refresh?.();
        });
      })
    );
    body.appendChild(toolbar);

    const status = mode === "llm" ? "LLM suggestions" : mode === "offline" ? "Offline heuristic suggestions" : mode;
    body.appendChild(el(doc, "div", "gt-empty", "Mode: " + status));
    if (lastError) {
      body.appendChild(el(doc, "div", "gt-recovery-crash", lastError));
    }

    if (!suggestions.length) {
      body.appendChild(el(doc, "div", "gt-empty", "No suggestions yet. Click Analyze groups."));
    } else {
      for (const suggestion of suggestions) {
        const row = el(doc, "div", "gt-recovery-row");
        row.setAttribute("data-ai-group-id", suggestion.groupId);
        const info = el(doc, "div", "gt-recovery-main");
        info.appendChild(el(doc, "div", "gt-recovery-title", suggestion.name));
        info.appendChild(
          el(
            doc,
            "div",
            "gt-recovery-meta",
            "Current: " + suggestion.currentName + " · " + suggestion.reason
          )
        );
        row.appendChild(info);
        const actions = el(doc, "div", "gt-section-actions");
        actions.appendChild(
          button(doc, "Apply name", function () {
            void ext.execute(
              "group.rename",
              { groupId: suggestion.groupId, name: suggestion.name },
              ctx.windowId
            ).then(function (result) {
              if (result && result.ok) {
                suggestions = suggestions.filter(function (item) {
                  return item.groupId !== suggestion.groupId;
                });
              }
              ctx.refresh?.();
            });
          })
        );
        row.appendChild(actions);
        body.appendChild(row);
      }
    }

    details.appendChild(body);
    return details;
  }

  function initialize(groupTabApi) {
    api = groupTabApi;
    ext = api.createExtension({
      id: "ai-organizer",
      name: "AI Organizer Reference",
      version: "0.1.0",
    });
    ext.registerCommand({
      id: "aiOrganizer.analyze",
      title: "AI Organizer: analyze group names",
      palette: true,
      run: async function (_args, ctx) {
        await analyze(ctx.windowId);
        ctx.toast("AI Organizer: " + suggestions.length + " suggestions (" + mode + ")");
        return { count: suggestions.length, mode: mode, error: lastError };
      },
    });
    ext.registerSlot({
      id: "ai-organizer.slot.panel",
      slot: "hub.panels",
      title: "AI Organizer",
      icon: "wand",
      priority: 26,
      render: renderPanel,
    });
  }

  function waitForApi() {
    attempts += 1;
    const groupTab = Zotero.GroupTab;
    if (groupTab && groupTab.api) {
      initialize(groupTab.api);
      return;
    }
    if (attempts < 240) {
      retryTimer = setTimeout(waitForApi, 500);
    }
  }

  Zotero.AIOrganizerExample = {
    startup: function () {
      attempts = 0;
      waitForApi();
    },
    shutdown: function () {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      try {
        if (ext) {
          ext.dispose();
        }
      } catch (_) {}
      ext = null;
      api = null;
      suggestions = [];
      mode = "idle";
      lastError = "";
    },
  };
})();
