import { toDisposable, type Disposable } from "../kernel/disposables";
import type { EventBus } from "../kernel/event-bus";
import type { ScopedLogger } from "../kernel/logger";
import type { ClockPort, StatePersistencePort } from "../core/ports";
import {
  cloneState,
  createEmptyState,
  normalizeState,
  type FeatureEnvelope,
  type StateFile,
} from "../core/domain/types";
import { assertValidCoreState } from "../core/domain/invariants";
import type { FeatureStorage, FeatureStorageNamespace } from "../kernel/contracts";

export interface StateStoreOptions {
  persistence: StatePersistencePort;
  logger: ScopedLogger;
  events?: EventBus;
  clock?: ClockPort;
  debounceMs?: number;
  /** Retry delays for failed saves; tests can pass an empty array. */
  retryDelaysMs?: number[];
}

export interface StateLoadInfo {
  source: "main" | "backup" | "none";
  recoveredFromBackup: boolean;
  error?: string;
  readOnly: boolean;
}

const defaultClock: ClockPort = { now: () => Date.now() };

/**
 * Single writer for state.json. Mutations are immutable at the boundary
 * (clone -> mutate -> validate -> commit), debounced on disk, and retried with
 * exponential backoff. A failed save flips the store into degraded mode so the
 * UI can warn instead of silently losing changes.
 */
export class StateStore implements FeatureStorageNamespace {
  private state: StateFile = createEmptyState();
  private readonly persistence: StatePersistencePort;
  private readonly logger: ScopedLogger;
  private readonly events?: EventBus;
  private readonly clock: ClockPort;
  private readonly debounceMs: number;
  private readonly retryDelaysMs: number[];
  private readonly listeners = new Set<(state: StateFile) => void>();
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private saveChain: Promise<void> = Promise.resolve();
  private dirty = false;
  private loaded = false;
  private loadInfo: StateLoadInfo = {
    source: "none",
    recoveredFromBackup: false,
    readOnly: false,
  };
  private degraded = false;

  constructor(options: StateStoreOptions) {
    this.persistence = options.persistence;
    this.logger = options.logger;
    this.events = options.events;
    this.clock = options.clock ?? defaultClock;
    this.debounceMs = options.debounceMs ?? 300;
    this.retryDelaysMs = options.retryDelaysMs ?? [100, 300, 900];
  }

  async load(): Promise<StateLoadInfo> {
    if (this.loaded) {
      return this.loadInfo;
    }
    let result;
    try {
      result = await this.persistence.load();
    } catch (error) {
      result = { data: null, source: "none" as const, error: String(error) };
    }
    if (result.data !== null && result.data !== undefined) {
      try {
        this.state = normalizeState(result.data, this.clock.now());
      } catch (error) {
        this.logger.error("state.normalize_failed", String(error));
        this.state = createEmptyState(this.clock.now());
        this.loadInfo = {
          source: "none",
          recoveredFromBackup: false,
          error: String(error),
          readOnly: true,
        };
        this.degraded = true;
        this.loaded = true;
        return this.loadInfo;
      }
    } else {
      this.state = createEmptyState(this.clock.now());
    }

    const recoveredFromBackup = result.source === "backup";
    const readOnly = result.source === "none" && Boolean(result.error);
    this.loadInfo = {
      source: result.source,
      recoveredFromBackup,
      ...(result.error ? { error: result.error } : {}),
      readOnly,
    };
    this.degraded = readOnly;
    this.loaded = true;

    if (recoveredFromBackup) {
      this.logger.warn("state.recovered_from_backup", "state.json was unreadable; loaded state.bak.json");
      this.events?.emit("state:recovered", { source: "backup" });
    }
    if (result.error) {
      this.logger.error("state.load_error", result.error);
    }
    this.logger.info("state.loaded", "State loaded", {
      source: result.source,
      revision: this.state.revision,
      groups: Object.keys(this.state.core.groups).length,
      windows: Object.keys(this.state.core.bindings).length,
    });
    return this.loadInfo;
  }

  getLoadInfo(): StateLoadInfo {
    return this.loadInfo;
  }

  isDegraded(): boolean {
    return this.degraded;
  }

  isReadOnly(): boolean {
    return this.loadInfo.readOnly;
  }

  getSnapshot(): StateFile {
    return cloneState(this.state);
  }

  /** Internal read-only view; callers must not mutate. */
  peek(): StateFile {
    return this.state;
  }

  subscribe(listener: (state: StateFile) => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  mutate(mutator: (draft: StateFile) => void, options: { immediate?: boolean } = {}): StateFile {
    const draft = cloneState(this.state);
    mutator(draft);
    assertValidCoreState(draft.core);
    draft.revision = this.state.revision + 1;
    draft.savedAt = this.clock.now();
    this.state = draft;
    this.dirty = true;
    for (const listener of [...this.listeners]) {
      try {
        listener(draft);
      } catch (error) {
        this.logger.error("state.listener_failed", String(error));
      }
    }
    if (options.immediate || this.debounceMs <= 0) {
      this.scheduleSave(0);
    } else {
      this.scheduleSave(this.debounceMs);
    }
    return draft;
  }

  /** Writes pending changes now (used on shutdown and before quitting). */
  async flush(): Promise<void> {
    if (this.saveTimer !== undefined) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    if (this.dirty && !this.loadInfo.readOnly) {
      await this.performSave();
    }
    await this.saveChain;
  }

  async snapshot(kind: string, id: string): Promise<string | null> {
    return this.persistence.snapshot(kind, id, this.getSnapshot());
  }

  namespace<T>(
    id: string,
    spec: {
      schemaVersion: number;
      defaultData: T;
      migrations?: Array<{ to: number; migrate: (old: any) => any }>;
    },
  ): FeatureStorage<T> {
    this.ensureEnvelope(id, spec);
    const store = this;
    return {
      get(): T {
        const envelope = store.state.ext[id];
        return envelope ? (JSON.parse(JSON.stringify(envelope.data)) as T) : (JSON.parse(JSON.stringify(spec.defaultData)) as T);
      },
      async update(mutator: (draft: T) => void | T, options?: { immediate?: boolean }): Promise<T> {
        let nextValue!: T;
        store.mutate(
          (draft) => {
            const envelope = draft.ext[id] ?? {
              schemaVersion: spec.schemaVersion,
              data: JSON.parse(JSON.stringify(spec.defaultData)),
            };
            const working = JSON.parse(JSON.stringify(envelope.data ?? spec.defaultData)) as T;
            const returned = mutator(working);
            const finalValue = returned === undefined ? working : returned;
            envelope.schemaVersion = spec.schemaVersion;
            envelope.data = finalValue;
            draft.ext[id] = envelope;
            nextValue = finalValue;
          },
          options,
        );
        if (options?.immediate) {
          await store.flush();
        }
        return nextValue;
      },
      subscribe(listener: (next: T) => void): Disposable {
        return store.subscribe(() => {
          try {
            listener(JSON.parse(JSON.stringify(store.state.ext[id]?.data ?? spec.defaultData)) as T);
          } catch (error) {
            store.logger.error("state.namespace_listener_failed", String(error));
          }
        });
      },
    };
  }

  private ensureEnvelope<T>(
    id: string,
    spec: {
      schemaVersion: number;
      defaultData: T;
      migrations?: Array<{ to: number; migrate: (old: any) => any }>;
    },
  ): void {
    const existing = this.state.ext[id] as FeatureEnvelope | undefined;
    if (!existing) {
      this.state.ext[id] = {
        schemaVersion: spec.schemaVersion,
        data: JSON.parse(JSON.stringify(spec.defaultData)),
      };
      return;
    }
    let currentVersion = existing.schemaVersion;
    if (currentVersion >= spec.schemaVersion) {
      return;
    }
    let data = existing.data;
    const migrations = [...(spec.migrations ?? [])].sort((a, b) => a.to - b.to);
    for (const migration of migrations) {
      if (migration.to > currentVersion && migration.to <= spec.schemaVersion) {
        this.logger.info("migration.run", `Migrating ext.${id} to v${migration.to}`, {
          featureId: id,
          from: currentVersion,
          to: migration.to,
        });
        this.events?.emit("migration:before", { featureId: id, from: currentVersion, to: migration.to });
        try {
          data = migration.migrate(data);
        } catch (error) {
          this.logger.error("migration.failed", String(error), {
            featureId: id,
            from: currentVersion,
            to: migration.to,
          });
          this.events?.emit("migration:failed", {
            featureId: id,
            from: currentVersion,
            to: migration.to,
            error: String(error),
          });
          throw error;
        }
        currentVersion = migration.to;
        this.events?.emit("migration:after", { featureId: id, from: currentVersion, to: migration.to });
      }
    }
    existing.schemaVersion = spec.schemaVersion;
    existing.data = data;
  }

  private scheduleSave(delayMs: number): void {
    if (this.loadInfo.readOnly) {
      return;
    }
    if (this.saveTimer !== undefined) {
      clearTimeout(this.saveTimer);
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      void this.performSave();
    }, delayMs);
  }

  private async performSave(): Promise<void> {
    if (!this.dirty || this.loadInfo.readOnly) {
      return;
    }
    this.dirty = false;
    const revision = this.state.revision;
    const snapshot = this.getSnapshot();
    const startedAt = this.clock.now();
    this.events?.emit("state:beforeSave", { revision });
    const run = async (): Promise<void> => {
      let lastError: unknown;
      for (let attempt = 0; attempt <= this.retryDelaysMs.length; attempt += 1) {
        try {
          await this.persistence.save(snapshot);
          if (this.degraded) {
            this.degraded = false;
            this.logger.info("state.save_recovered", "State saving recovered");
          }
          const ms = this.clock.now() - startedAt;
          this.logger.debug("state.saved", "State saved", { revision, ms });
          await this.events?.emit("state:saved", { revision, ms });
          return;
        } catch (error) {
          lastError = error;
          if (attempt < this.retryDelaysMs.length) {
            const delay = this.retryDelaysMs[attempt] ?? 100;
            await new Promise((resolve) => setTimeout(resolve, delay));
          }
        }
      }
      this.degraded = true;
      if (this.state.revision === revision) {
        this.dirty = true;
      }
      this.logger.error("state.save_failed", "State could not be saved", {
        revision,
        error: String(lastError),
      });
      await this.events?.emit("state:saveFailed", { revision, error: String(lastError) });
    };
    this.saveChain = this.saveChain.then(run).catch((error) => {
      this.logger.error("state.save_chain_failed", String(error));
    });
    await this.saveChain;
  }
}
