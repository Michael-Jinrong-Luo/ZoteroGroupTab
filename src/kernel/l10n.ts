import type { L10n } from "./contracts";
import { ALL_MESSAGE_IDS, EN_MESSAGES, fallbackMessages } from "../locale/messages";

export function interpolate(template: string, args?: Record<string, string | number>): string {
  if (!args) {
    return template;
  }
  return template.replace(/\{\s*\$?([A-Za-z0-9_-]+)\s*\}/g, (match, name: string) => {
    const value = args[name];
    return value === undefined ? match : String(value);
  });
}

export class L10nService implements L10n {
  readonly locale: string;
  private messages: Record<string, string> = {};
  private readonly fallback: Record<string, string>;
  private readonly listeners = new Set<() => void>();
  private loadedDocs = new WeakSet<Document>();

  constructor(locale?: string) {
    this.locale = locale || detectLocale();
    this.fallback = fallbackMessages(this.locale);
  }

  t(id: string, args?: Record<string, string | number>): string {
    const template = this.messages[id] ?? this.fallback[id] ?? EN_MESSAGES[id] ?? id;
    return interpolate(template, args);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Registers the plugin FTL link in the window and pulls every message into
   * a synchronous map. If Fluent fails (older host, missing file), fallbacks
   * keep the UI usable and the failure is reported via onError.
   */
  async loadForDocument(
    win: Window,
    onError?: (message: string, error?: unknown) => void,
  ): Promise<boolean> {
    const doc = win.document;
    if (!doc || this.loadedDocs.has(doc)) {
      return true;
    }
    this.loadedDocs.add(doc);
    try {
      ensureFtlLink(doc);
      const l10n = (doc as any).l10n;
      if (!l10n || typeof l10n.formatValues !== "function") {
        onError?.("document.l10n is unavailable; using fallback messages");
        return false;
      }
      const values: string[] = await l10n.formatValues(ALL_MESSAGE_IDS.map((id) => ({ id })));
      const loaded: Record<string, string> = {};
      ALL_MESSAGE_IDS.forEach((id, index) => {
        const value = values[index];
        if (typeof value === "string" && value && value !== id) {
          loaded[id] = value;
        }
      });
      if (Object.keys(loaded).length) {
        this.messages = { ...this.messages, ...loaded };
        for (const listener of [...this.listeners]) {
          try {
            listener();
          } catch {
            // UI refresh is best-effort.
          }
        }
      }
      return Object.keys(loaded).length > 0;
    } catch (error) {
      onError?.("Failed to load plugin FTL messages; using fallback messages", error);
      return false;
    }
  }
}

function detectLocale(): string {
  try {
    if (typeof Zotero !== "undefined" && Zotero.locale) {
      return String(Zotero.locale);
    }
  } catch {
    // Ignore.
  }
  try {
    if (typeof Services !== "undefined" && Services.locale?.appLocaleAsBCP47) {
      return String(Services.locale.appLocaleAsBCP47);
    }
  } catch {
    // Ignore.
  }
  return "en-US";
}

export function ensureFtlLink(doc: Document): void {
  const id = "grouptab-ftl-link";
  if (doc.getElementById(id)) {
    return;
  }
  const link = doc.createElementNS("http://www.w3.org/1999/xhtml", "link") as HTMLLinkElement;
  link.id = id;
  link.setAttribute("rel", "localization");
  link.setAttribute("href", "grouptab.ftl");
  const linkset = doc.querySelector("linkset");
  if (linkset) {
    linkset.appendChild(link);
  } else {
    (doc.head ?? doc.documentElement).appendChild(link);
  }
}
