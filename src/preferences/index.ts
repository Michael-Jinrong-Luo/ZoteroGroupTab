/**
 * Zotero Settings pane script for Group Tab. Runs in a sandbox whose global
 * prototype is the preferences window; it only talks to the plugin through
 * `Zotero.GroupTab.preferences` and never touches plugin internals directly.
 */

const HTML_NS = "http://www.w3.org/1999/xhtml";

interface PrefFieldModel {
  key: string;
  type: "boolean" | "string" | "number" | "enum";
  value: unknown;
  label: string;
  description?: string;
  options?: Array<{ value: string; label: string }>;
}

interface PrefFeatureModel {
  id: string;
  name: string;
  version: string;
  status: string;
  protected: boolean;
  enabled: boolean;
  canToggle: boolean;
  meta: string;
  settings: PrefFieldModel[];
}

interface PrefSectionModel {
  id: string;
  title: string;
  description?: string;
  fields?: PrefFieldModel[];
  features?: PrefFeatureModel[];
  info?: Array<{ label: string; value: string }>;
  action?: { id: string; label: string };
}

interface PreferencesModel {
  sections: PrefSectionModel[];
  texts: {
    loading: string;
    unavailable: string;
    exportOk: string;
    exportFailed: string;
    protectedLabel: string;
    about: string;
    versionLine: string;
  };
}

interface PreferencesApi {
  getModel(): PreferencesModel;
  setGeneral(key: string, value: unknown): boolean;
  setFeatureEnabled(id: string, enabled: boolean): Promise<boolean>;
  setFeatureSetting(featureId: string, key: string, value: unknown): boolean;
  runAction(
    actionId: string,
    args?: Record<string, unknown>,
  ): Promise<{ ok: boolean; value?: unknown; error?: string }>;
}

let flash: { text: string; kind: "ok" | "error" } | null = null;
let flashTimer: ReturnType<typeof setTimeout> | undefined;
let busy = false;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElementNS(HTML_NS, tag) as HTMLElementTagNameMap[K];
  if (className) {
    node.setAttribute("class", className);
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function setFlash(text: string, kind: "ok" | "error"): void {
  flash = { text, kind };
  if (flashTimer !== undefined) {
    clearTimeout(flashTimer);
  }
  flashTimer = setTimeout(() => {
    flash = null;
    flashTimer = undefined;
    render();
  }, 6000);
}

function getRoot(): HTMLElement | null {
  return document.getElementById("grouptab-settings-root");
}

function api(): PreferencesApi | undefined {
  try {
    return (Zotero as any).GroupTab?.preferences as PreferencesApi | undefined;
  } catch {
    return undefined;
  }
}

function buildSwitch(
  checked: boolean,
  disabled: boolean,
  onChange: (next: boolean) => void,
): HTMLElement {
  const label = h("label", "gt-settings-switch");
  const input = h("input");
  input.setAttribute("type", "checkbox");
  if (checked) {
    input.setAttribute("checked", "checked");
  }
  if (disabled) {
    input.setAttribute("disabled", "disabled");
  }
  input.addEventListener("change", () => onChange(Boolean(input.checked)));
  const track = h("span", "gt-settings-switch-track");
  label.appendChild(input);
  label.appendChild(track);
  return label;
}

function buildFieldControl(
  field: PrefFieldModel,
  onChange: (value: unknown) => void,
): HTMLElement {
  if (field.type === "boolean") {
    return buildSwitch(Boolean(field.value), false, onChange);
  }
  if (field.type === "enum" && field.options?.length) {
    const select = h("select", "gt-settings-select");
    for (const option of field.options) {
      const opt = h("option", undefined, option.label);
      opt.setAttribute("value", option.value);
      if (String(field.value) === option.value) {
        opt.setAttribute("selected", "selected");
      }
      select.appendChild(opt);
    }
    select.addEventListener("change", () => onChange(select.value));
    return select;
  }
  if (field.type === "number") {
    const input = h("input", "gt-settings-input");
    input.setAttribute("type", "number");
    input.setAttribute("value", String(field.value ?? ""));
    input.addEventListener("change", () => onChange(Number(input.value)));
    return input;
  }
  const input = h("input", "gt-settings-input");
  input.setAttribute("type", "text");
  input.setAttribute("value", String(field.value ?? ""));
  input.addEventListener("change", () => onChange(input.value));
  return input;
}

function buildFieldRow(
  field: PrefFieldModel,
  onChange: (value: unknown) => void,
): HTMLElement {
  const row = h("div", "gt-settings-row");
  const text = h("div", "gt-settings-row-text");
  text.appendChild(h("div", "gt-settings-row-label", field.label));
  if (field.description) {
    text.appendChild(h("div", "gt-settings-row-desc", field.description));
  }
  row.appendChild(text);
  const control = h("div", "gt-settings-row-control");
  control.appendChild(buildFieldControl(field, onChange));
  row.appendChild(control);
  return row;
}

function render(): void {
  try {
    renderUnsafe();
  } catch (error) {
    try {
      const root = getRoot();
      if (root) {
        while (root.firstChild) {
          root.removeChild(root.firstChild);
        }
        root.appendChild(
          h("div", "gt-settings-empty", `Group Tab settings failed: ${String(error)}`),
        );
      }
    } catch {
      // Ignore: never let a rendering error break Zotero's Settings window.
    }
  }
}

function renderUnsafe(): void {
  const root = getRoot();
  if (!root) {
    return;
  }
  while (root.firstChild) {
    root.removeChild(root.firstChild);
  }
  const bridge = api();
  if (!bridge) {
    root.appendChild(
      h("div", "gt-settings-empty", "Group Tab is not available. Enable the plugin and reopen Settings."),
    );
    return;
  }
  let model: PreferencesModel;
  try {
    model = bridge.getModel();
  } catch (error) {
    root.appendChild(h("div", "gt-settings-empty", String(error)));
    return;
  }

  if (flash) {
    const message = h(
      "div",
      `gt-settings-message ${flash.kind === "ok" ? "gt-message-ok" : "gt-message-error"}`,
      flash.text,
    );
    root.appendChild(message);
  }

  for (const section of model.sections) {
    const sectionEl = h("section", "gt-settings-section");
    sectionEl.setAttribute("data-section", section.id);
    sectionEl.appendChild(h("h2", "gt-settings-section-title", section.title));
    if (section.description) {
      sectionEl.appendChild(h("p", "gt-settings-section-desc", section.description));
    }
    const card = h("div", "gt-settings-card");

    if (section.fields?.length) {
      for (const field of section.fields) {
        card.appendChild(
          buildFieldRow(field, (value) => {
            if (busy) {
              return;
            }
            busy = true;
            try {
              bridge.setGeneral(field.key, value);
            } finally {
              busy = false;
            }
            render();
          }),
        );
      }
    }

    if (section.features?.length) {
      for (const feature of section.features) {
        const head = h("div", "gt-settings-module-head");
        head.setAttribute("data-feature-id", feature.id);
        const title = h("div", "gt-settings-module-title");
        title.appendChild(h("span", "gt-settings-module-name", feature.name));
        const statusClass =
          feature.status === "active"
            ? "gt-pill-active"
            : feature.status === "failed"
              ? "gt-pill-failed"
              : "gt-pill-disabled";
        const pill = h(
          "span",
          `gt-settings-pill ${statusClass}`,
          feature.meta,
        );
        title.appendChild(pill);
        if (feature.protected) {
          title.appendChild(
            h("span", "gt-settings-pill gt-pill-core", model.texts.protectedLabel),
          );
        }
        head.appendChild(title);
        head.appendChild(
          buildSwitch(feature.enabled, !feature.canToggle || busy, (next) => {
            if (busy) {
              return;
            }
            busy = true;
            void bridge
              .setFeatureEnabled(feature.id, next)
              .catch(() => false)
              .finally(() => {
                busy = false;
                render();
              });
          }),
        );
        card.appendChild(head);

        if (feature.settings.length) {
          const fields = h("div", "gt-settings-module-fields");
          for (const field of feature.settings) {
            fields.appendChild(
              buildFieldRow(field, (value) => {
                if (busy) {
                  return;
                }
                busy = true;
                try {
                  bridge.setFeatureSetting(feature.id, field.key, value);
                } finally {
                  busy = false;
                }
                render();
              }),
            );
          }
          card.appendChild(fields);
        }
      }
    }

    if (section.info?.length) {
      for (const info of section.info) {
        const row = h("div", "gt-settings-info-row");
        row.appendChild(h("span", "gt-settings-info-label", info.label));
        row.appendChild(h("span", "gt-settings-info-value", info.value));
        card.appendChild(row);
      }
    }

    if (section.action) {
      const actions = h("div", "gt-settings-actions");
      const button = h("button", "gt-settings-btn", section.action.label);
      button.setAttribute("type", "button");
      const action = section.action;
      button.addEventListener("click", () => {
        if (busy) {
          return;
        }
        busy = true;
        button.setAttribute("disabled", "disabled");
        void bridge
          .runAction(action.id, {})
          .then((result) => {
            if (result.ok) {
              const value = result.value as { path?: string } | undefined;
              setFlash(
                value?.path
                  ? model.texts.exportOk.replace("{$path}", value.path)
                  : model.texts.exportOk.replace("{$path}", ""),
                "ok",
              );
            } else {
              setFlash(
                model.texts.exportFailed.replace("{$reason}", result.error ?? ""),
                "error",
              );
            }
          })
          .catch((error) => {
            setFlash(model.texts.exportFailed.replace("{$reason}", String(error)), "error");
          })
          .finally(() => {
            busy = false;
            render();
          });
      });
      actions.appendChild(button);
      card.appendChild(actions);
    }

    sectionEl.appendChild(card);
    root.appendChild(sectionEl);
  }
}

function waitForRoot(attempt = 0): void {
  try {
    const root = getRoot();
    if (root) {
      render();
      return;
    }
    if (attempt > 100) {
      return;
    }
    setTimeout(() => waitForRoot(attempt + 1), 50);
  } catch {
    // Never throw at script load time: a thrown loadSubScript would abort
    // Zotero's pane loading and leave the previous pane on screen.
  }
}

waitForRoot();
