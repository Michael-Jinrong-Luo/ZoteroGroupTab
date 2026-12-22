import { toDisposable, type Disposable } from "./disposables";

/**
 * Feature-scoped service container. Each service is owned by the feature that
 * provided it so disabling that feature removes its services automatically.
 */
export class ServiceContainer {
  private readonly entries = new Map<string, { owner: string; value: unknown }>();

  provide<T>(owner: string, id: string, value: T): Disposable {
    const existing = this.entries.get(id);
    if (existing && existing.owner !== owner) {
      throw new Error(`Service '${id}' is already provided by '${existing.owner}'`);
    }
    this.entries.set(id, { owner, value });
    return toDisposable(() => {
      const current = this.entries.get(id);
      if (current && current.owner === owner && current.value === value) {
        this.entries.delete(id);
      }
    });
  }

  get<T>(id: string): T {
    const entry = this.entries.get(id);
    if (!entry) {
      throw new Error(`Service '${id}' is not available`);
    }
    return entry.value as T;
  }

  tryGet<T>(id: string): T | undefined {
    return this.entries.get(id)?.value as T | undefined;
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  removeByOwner(owner: string): void {
    for (const [id, entry] of [...this.entries]) {
      if (entry.owner === owner) {
        this.entries.delete(id);
      }
    }
  }

  list(): Array<{ id: string; owner: string }> {
    return [...this.entries].map(([id, entry]) => ({ id, owner: entry.owner }));
  }

  clear(): void {
    this.entries.clear();
  }
}
