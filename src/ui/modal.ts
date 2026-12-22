export interface ModalOption {
  id: string;
  label: string;
  description?: string;
  primary?: boolean;
  danger?: boolean;
}

export interface ChoiceModalOptions {
  title: string;
  message?: string;
  options: ModalOption[];
  cancelLabel: string;
  rememberLabel?: string;
}

export interface ChoiceModalResult {
  choice: string;
  remember: boolean;
}

/**
 * Generic in-window choice dialog used by features that need a decision before
 * running a command (e.g. how to open a workspace). Rendered inside the Zotero
 * main window with Group Tab styles; resolves null when dismissed (Esc,
 * backdrop or Cancel). The host's dispose sweep removes any leftover nodes
 * because the backdrop carries `data-gt-owner="grouptab"`.
 */
export function openChoiceModal(
  win: Window,
  options: ChoiceModalOptions,
): Promise<ChoiceModalResult | null> {
  return new Promise((resolve) => {
    const doc = win.document;
    const backdrop = doc.createElement("div");
    backdrop.className = "gt-modal-backdrop";
    backdrop.setAttribute("data-gt-owner", "grouptab");
    backdrop.setAttribute("data-gt-modal", "choice");

    const dialog = doc.createElement("div");
    dialog.className = "gt-modal";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");

    const title = doc.createElement("div");
    title.className = "gt-modal-title";
    title.textContent = options.title;
    dialog.appendChild(title);

    if (options.message) {
      const message = doc.createElement("div");
      message.className = "gt-modal-message";
      message.textContent = options.message;
      dialog.appendChild(message);
    }

    let remember = false;
    if (options.rememberLabel) {
      const rememberRow = doc.createElement("label");
      rememberRow.className = "gt-modal-remember";
      const checkbox = doc.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "gt-modal-remember-input";
      checkbox.addEventListener("change", () => {
        remember = checkbox.checked;
      });
      rememberRow.appendChild(checkbox);
      rememberRow.appendChild(doc.createTextNode(options.rememberLabel));
      dialog.appendChild(rememberRow);
    }

    const actions = doc.createElement("div");
    actions.className = "gt-modal-actions";

    const finish = (result: ChoiceModalResult | null): void => {
      try {
        win.removeEventListener("keydown", onKeyDown, true);
      } catch {
        // Ignore.
      }
      backdrop.remove();
      resolve(result);
    };

    const onKeyDown = (event: Event): void => {
      const key = (event as KeyboardEvent).key;
      if (key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(null);
      }
    };

    for (const option of options.options) {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = `gt-btn gt-modal-option${
        option.primary ? " gt-primary" : option.danger ? " gt-danger" : ""
      }`;
      button.setAttribute("data-gt-modal-choice", option.id);
      button.textContent = option.label;
      if (option.description) {
        button.title = option.description;
      }
      button.addEventListener("click", () => finish({ choice: option.id, remember }));
      actions.appendChild(button);
    }

    const cancel = doc.createElement("button");
    cancel.type = "button";
    cancel.className = "gt-btn gt-modal-cancel";
    cancel.setAttribute("data-gt-modal-choice", "cancel");
    cancel.textContent = options.cancelLabel;
    cancel.addEventListener("click", () => finish(null));
    actions.appendChild(cancel);
    dialog.appendChild(actions);

    backdrop.appendChild(dialog);
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) {
        finish(null);
      }
    });
    win.addEventListener("keydown", onKeyDown, true);
    (doc.body ?? doc.documentElement).appendChild(backdrop);
  });
}
