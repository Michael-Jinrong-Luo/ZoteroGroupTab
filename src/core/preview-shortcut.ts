/**
 * Parsing/normalization for the "large preview" shortcut. The shortcut is a
 * set of keys that must all be held while a tab hover preview is showing
 * (for example `Tab`, `Tab+A`, or `Shift+Tab`). It is deliberately independent
 * of Zotero/Gecko APIs so the state normalizer, settings bridge and preview
 * controller can share it.
 */
export const DEFAULT_LARGE_PREVIEW_SHORTCUT = "Tab";

const MAX_SHORTCUT_TOKENS = 5;
const MAX_SHORTCUT_LENGTH = 60;

const ALIASES: Record<string, string> = {
  ctrl: "control",
  control: "control",
  cmd: "meta",
  command: "meta",
  meta: "meta",
  super: "meta",
  win: "meta",
  windows: "meta",
  option: "alt",
  opt: "alt",
  alt: "alt",
  shift: "shift",
  tab: "tab",
  space: "space",
  " ": "space",
  esc: "escape",
  escape: "escape",
  enter: "enter",
  return: "enter",
  backspace: "backspace",
  del: "delete",
  delete: "delete",
  ins: "insert",
  insert: "insert",
  up: "arrowup",
  down: "arrowdown",
  left: "arrowleft",
  right: "arrowright",
  pageup: "pageup",
  pagedown: "pagedown",
  home: "home",
  end: "end",
};

const DISPLAY: Record<string, string> = {
  control: "Ctrl",
  meta: "Meta",
  alt: "Alt",
  shift: "Shift",
  tab: "Tab",
  space: "Space",
  escape: "Esc",
  enter: "Enter",
  backspace: "Backspace",
  delete: "Delete",
  insert: "Insert",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  pageup: "PageUp",
  pagedown: "PageDown",
  home: "Home",
  end: "End",
};

function normalizeToken(raw: string): string {
  if (raw === " ") {
    return "space";
  }
  const token = raw.trim();
  if (!token) {
    return "";
  }
  const lower = token.toLowerCase();
  if (ALIASES[lower]) {
    return ALIASES[lower];
  }
  return lower;
}

/** Canonical lower-case tokens used for key matching. */
export function previewShortcutTokens(raw: unknown): string[] {
  const text = typeof raw === "string" ? raw : "";
  const tokens = text
    .slice(0, MAX_SHORTCUT_LENGTH)
    .split("+")
    .map(normalizeToken)
    .filter(Boolean);
  const unique = [...new Set(tokens)].slice(0, MAX_SHORTCUT_TOKENS);
  return unique.length ? unique : ["tab"];
}

function displayToken(token: string): string {
  if (DISPLAY[token]) {
    return DISPLAY[token];
  }
  if (/^f\d{1,2}$/.test(token)) {
    return token.toUpperCase();
  }
  if (token.length === 1) {
    return token.toUpperCase();
  }
  return token;
}

/** Human-readable, canonical shortcut text (e.g. `Tab+A`). */
export function normalizePreviewShortcut(raw: unknown): string {
  return previewShortcutTokens(raw).map(displayToken).join("+");
}

/** Map a KeyboardEvent (main window or subframe) to a shortcut token. */
export function shortcutTokenForEvent(event: {
  key?: unknown;
  code?: unknown;
}): string {
  const rawKey = typeof event.key === "string" ? event.key : "";
  let token = normalizeToken(rawKey);
  if (token && token !== "unidentified" && token !== "dead" && token !== "process") {
    return token;
  }
  const code = typeof event.code === "string" ? event.code : "";
  if (code === "Tab") {
    return "tab";
  }
  if (code === "Space") {
    return "space";
  }
  if (/^Key[A-Z]$/.test(code)) {
    return code.slice(3).toLowerCase();
  }
  if (/^Digit\d$/.test(code)) {
    return code.slice(5);
  }
  if (/^Numpad\d$/.test(code)) {
    return code.slice(6);
  }
  if (code.startsWith("Shift")) {
    return "shift";
  }
  if (code.startsWith("Control")) {
    return "control";
  }
  if (code.startsWith("Alt")) {
    return "alt";
  }
  if (code.startsWith("Meta")) {
    return "meta";
  }
  return token;
}
