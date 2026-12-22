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

export interface TextModalOptions {
  title: string;
  message?: string;
  initialValue?: string;
  placeholder?: string;
  confirmLabel: string;
  cancelLabel: string;
}

/**
 * Small in-window single-line text prompt (used for group renaming). Resolves
 * the trimmed value on Save / Enter, or null on Cancel / Esc / backdrop click.
 */
export function openTextModal(
  win: Window,
  options: TextModalOptions,
): Promise<string | null> {
  return new Promise((resolve) => {
    const doc = win.document;
    const backdrop = doc.createElement("div");
    backdrop.className = "gt-modal-backdrop";
    backdrop.setAttribute("data-gt-owner", "grouptab");
    backdrop.setAttribute("data-gt-modal", "text");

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

    const input = doc.createElement("input");
    input.type = "text";
    input.className = "gt-modal-input";
    input.value = options.initialValue ?? "";
    if (options.placeholder) {
      input.placeholder = options.placeholder;
    }
    input.setAttribute("data-gt-modal-input", "true");
    dialog.appendChild(input);

    const actions = doc.createElement("div");
    actions.className = "gt-modal-actions";
    const cancel = doc.createElement("button");
    cancel.type = "button";
    cancel.className = "gt-btn gt-modal-cancel";
    cancel.textContent = options.cancelLabel;
    const confirm = doc.createElement("button");
    confirm.type = "button";
    confirm.className = "gt-btn gt-primary";
    confirm.textContent = options.confirmLabel;
    actions.appendChild(cancel);
    actions.appendChild(confirm);
    dialog.appendChild(actions);

    let finished = false;
    const finish = (value: string | null): void => {
      if (finished) {
        return;
      }
      finished = true;
      try {
        win.removeEventListener("keydown", onKeyDown, true);
      } catch {
        // Ignore.
      }
      backdrop.remove();
      resolve(value === null ? null : value.trim());
    };
    const onKeyDown = (event: Event): void => {
      const key = (event as KeyboardEvent).key;
      if (key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(null);
      } else if (key === "Enter" && event.target === input) {
        event.preventDefault();
        event.stopPropagation();
        finish(input.value);
      }
    };
    cancel.addEventListener("click", () => finish(null));
    confirm.addEventListener("click", () => finish(input.value));
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) {
        finish(null);
      }
    });

    backdrop.appendChild(dialog);
    win.addEventListener("keydown", onKeyDown, true);
    (doc.body ?? doc.documentElement).appendChild(backdrop);
    try {
      input.focus();
      input.select();
    } catch {
      // Ignore focus failures.
    }
  });
}
