import type { PrefsPort } from "../core/ports";
import type { FeatureSettings, SettingDefinition } from "./contracts";
import type { Disposable } from "./disposables";

const PREFIX = "extensions.grouptab.features";

export function featurePrefKey(featureId: string, key: string): string {
  return `${PREFIX}.${featureId}.${key}`;
}

/**
 * Per-feature settings stored under extensions.grouptab.features.<id>.*.
 * Includes an implicit `enabled` key whose default comes from enabledByDefault.
 */
export class FeatureSettingsImpl implements FeatureSettings {
  private readonly defaults = new Map<string, unknown>();
  private readonly listeners = new Map<string, Set<(value: unknown) => void>>();
  private readonly lastValues = new Map<string, unknown>();
  private readonly prefDisposables: Disposable[] = [];

  constructor(
    private readonly featureId: string,
    definitions: SettingDefinition[] | undefined,
    private readonly prefs: PrefsPort,
    enabledByDefault: boolean,
  ) {
    this.defaults.set("enabled", enabledByDefault);
    for (const def of definitions ?? []) {
      this.defaults.set(def.key, def.default);
    }
    for (const key of this.defaults.keys()) {
      const prefKey = featurePrefKey(featureId, key);
      this.lastValues.set(key, this.get(key));
      this.prefDisposables.push(
        prefs.subscribe(prefKey, () => {
          this.notifyIfChanged(key);
        }),
      );
    }
  }

  get<T = unknown>(key: string): T {
    const raw = this.prefs.get(featurePrefKey(this.featureId, key));
    if (raw === undefined || raw === null) {
      return this.defaults.get(key) as T;
    }
    const fallback = this.defaults.get(key);
    if (typeof fallback === "boolean") {
      return Boolean(raw) as T;
    }
    if (typeof fallback === "number") {
      const value = Number(raw);
      return (Number.isFinite(value) ? value : fallback) as T;
    }
    return raw as T;
  }

  set(key: string, value: unknown): void {
    this.prefs.set(featurePrefKey(this.featureId, key), value);
    this.notifyIfChanged(key);
  }

  subscribe(key: string, listener: (value: unknown) => void): Disposable {
    const set = this.listeners.get(key) ?? new Set();
    set.add(listener);
    this.listeners.set(key, set);
    return {
      dispose: () => {
        set.delete(listener);
        if (!set.size) {
          this.listeners.delete(key);
        }
      },
    };
  }

  dispose(): void {
    for (const item of this.prefDisposables.splice(0)) {
      try {
        item.dispose();
      } catch {
        // Ignore.
      }
    }
    this.listeners.clear();
  }

  private notifyIfChanged(key: string): void {
    const value = this.get(key);
    if (this.lastValues.has(key) && Object.is(this.lastValues.get(key), value)) {
      return;
    }
    this.lastValues.set(key, value);
    for (const listener of [...(this.listeners.get(key) ?? [])]) {
      try {
        listener(value);
      } catch {
        // Settings listeners are isolated.
      }
    }
  }
}
