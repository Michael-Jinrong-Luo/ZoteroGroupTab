import type { PrefsPort } from "../../core/ports";
import { toDisposable, type Disposable } from "../../kernel/disposables";

/** Zotero preference adapter; all keys are global `extensions.grouptab.*`. */
export class ZoteroPrefsPort implements PrefsPort {
  get(key: string): unknown {
    try {
      return Zotero.Prefs.get(key, true);
    } catch {
      return undefined;
    }
  }

  set(key: string, value: unknown): void {
    Zotero.Prefs.set(key, value, true);
  }

  subscribe(key: string, listener: (value: unknown) => void): Disposable {
    let symbol: unknown;
    try {
      symbol = Zotero.Prefs.registerObserver(
        key,
        () => {
          try {
            listener(this.get(key));
          } catch {
            // Listener errors must not break preference observation.
          }
        },
        true,
      );
    } catch {
      return toDisposable(() => undefined);
    }
    return toDisposable(() => {
      try {
        if (symbol !== undefined) {
          Zotero.Prefs.unregisterObserver(symbol);
        }
      } catch {
        // Ignore.
      }
    });
  }
}
