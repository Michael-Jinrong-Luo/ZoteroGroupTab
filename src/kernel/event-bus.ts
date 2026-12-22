import { toDisposable, type Disposable } from "./disposables";

export interface EmitResult<T> {
  cancelled: boolean;
  reason?: string;
  payload: T;
}

export type Observer<T> = (payload: T) => void | Promise<void>;

export type InterceptorResult<T> = void | {
  cancel?: boolean;
  reason?: string;
  patch?: Partial<T>;
};

export type Interceptor<T> = (payload: T) => InterceptorResult<T> | Promise<InterceptorResult<T>>;

export interface EventBusOptions {
  interceptorTimeoutMs?: number;
  onError?: (event: string, error: unknown, kind: "observer" | "interceptor") => void;
}

interface ObserverEntry {
  handler: Observer<any>;
  once: boolean;
}

interface InterceptorEntry {
  handler: Interceptor<any>;
  priority: number;
}

/**
 * Two-semantics event bus:
 * - `on` observers are isolated and never block dispatch.
 * - `before` interceptors run serially (priority desc), may patch or cancel,
 *   and are bounded by a timeout so a broken feature cannot freeze core flows.
 */
export class EventBus {
  private readonly observers = new Map<string, Set<ObserverEntry>>();
  private readonly interceptors = new Map<string, InterceptorEntry[]>();
  private readonly interceptorTimeoutMs: number;
  private readonly onError: (event: string, error: unknown, kind: "observer" | "interceptor") => void;

  constructor(options: EventBusOptions = {}) {
    this.interceptorTimeoutMs = options.interceptorTimeoutMs ?? 200;
    this.onError = options.onError ?? (() => undefined);
  }

  on<T>(event: string, handler: Observer<T>, options: { once?: boolean } = {}): Disposable {
    const set = this.observers.get(event) ?? new Set<ObserverEntry>();
    const entry: ObserverEntry = { handler, once: Boolean(options.once) };
    set.add(entry);
    this.observers.set(event, set);
    return toDisposable(() => {
      set.delete(entry);
      if (!set.size) {
        this.observers.delete(event);
      }
    });
  }

  once<T>(event: string, handler: Observer<T>): Disposable {
    return this.on(event, handler, { once: true });
  }

  before<T>(event: string, handler: Interceptor<T>, options: { priority?: number } = {}): Disposable {
    const list = this.interceptors.get(event) ?? [];
    const entry: InterceptorEntry = { handler, priority: options.priority ?? 0 };
    list.push(entry);
    list.sort((a, b) => b.priority - a.priority);
    this.interceptors.set(event, list);
    return toDisposable(() => {
      const current = this.interceptors.get(event);
      if (!current) {
        return;
      }
      const index = current.indexOf(entry);
      if (index !== -1) {
        current.splice(index, 1);
      }
      if (!current.length) {
        this.interceptors.delete(event);
      }
    });
  }

  /**
   * Runs interceptors (serial, cancellable, patchable) and then notifies
   * observers. Observers are fire-and-forget; their rejections are reported.
   */
  async emit<T extends Record<string, unknown>>(event: string, payload: T): Promise<EmitResult<T>> {
    let current = { ...payload } as T;
    const list = this.interceptors.get(event);
    if (list?.length) {
      for (const entry of [...list]) {
        let result: InterceptorResult<T>;
        try {
          result = await this.withTimeout(Promise.resolve(entry.handler(current)));
        } catch (error) {
          this.onError(event, error, "interceptor");
          continue;
        }
        if (result && result.cancel) {
          return { cancelled: true, reason: result.reason ?? "cancelled", payload: current };
        }
        if (result && result.patch) {
          current = { ...current, ...(result.patch as Partial<T>) };
        }
      }
    }

    const set = this.observers.get(event);
    if (set?.size) {
      for (const entry of [...set]) {
        if (entry.once) {
          set.delete(entry);
        }
        try {
          const result = entry.handler(current);
          if (result && typeof (result as Promise<void>).catch === "function") {
            (result as Promise<void>).catch((error) => this.onError(event, error, "observer"));
          }
        } catch (error) {
          this.onError(event, error, "observer");
        }
      }
      if (!set.size) {
        this.observers.delete(event);
      }
    }

    return { cancelled: false, payload: current };
  }

  /**
   * Like `emit`, but awaits every observer serially and isolates failures.
   * Used for lifecycle events where cleanup must finish before exit
   * (e.g. `app:shutdown`).
   */
  async emitAsync<T extends Record<string, unknown>>(event: string, payload: T): Promise<EmitResult<T>> {
    let current = { ...payload } as T;
    const interceptors = this.interceptors.get(event);
    if (interceptors?.length) {
      for (const entry of [...interceptors]) {
        let result: InterceptorResult<T>;
        try {
          result = await this.withTimeout(Promise.resolve(entry.handler(current)));
        } catch (error) {
          this.onError(event, error, "interceptor");
          continue;
        }
        if (result && result.cancel) {
          return { cancelled: true, reason: result.reason ?? "cancelled", payload: current };
        }
        if (result && result.patch) {
          current = { ...current, ...(result.patch as Partial<T>) };
        }
      }
    }
    const set = this.observers.get(event);
    if (set?.size) {
      for (const entry of [...set]) {
        if (entry.once) {
          set.delete(entry);
        }
        try {
          await entry.handler(current);
        } catch (error) {
          this.onError(event, error, "observer");
        }
      }
      if (!set.size) {
        this.observers.delete(event);
      }
    }
    return { cancelled: false, payload: current };
  }

  private withTimeout<T>(promise: Promise<T>): Promise<T> {
    if (!this.interceptorTimeoutMs || this.interceptorTimeoutMs <= 0) {
      return promise;
    }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Interceptor timed out after ${this.interceptorTimeoutMs}ms`));
      }, this.interceptorTimeoutMs);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  listenerCount(event: string): number {
    return (this.observers.get(event)?.size ?? 0) + (this.interceptors.get(event)?.length ?? 0);
  }

  clear(): void {
    this.observers.clear();
    this.interceptors.clear();
  }
}
