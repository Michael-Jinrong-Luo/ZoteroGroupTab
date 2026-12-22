export interface Disposable {
  dispose(): void;
}

export function toDisposable(fn: () => void): Disposable {
  let disposed = false;
  return {
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      fn();
    },
  };
}

/**
 * Collects disposables and tears them down in reverse registration order.
 * Every cleanup is isolated so one failing teardown cannot leak the rest.
 */
export class DisposableStore implements Disposable {
  private readonly items: Disposable[] = [];
  private disposed = false;

  get size(): number {
    return this.items.length;
  }

  add<T extends Disposable>(item: T): T {
    if (this.disposed) {
      try {
        item.dispose();
      } catch {
        // Already disposing.
      }
      return item;
    }
    this.items.push(item);
    return item;
  }

  /** Registers a plain cleanup function and returns a disposable for it. */
  addFn(fn: () => void): Disposable {
    return this.add(toDisposable(fn));
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    while (this.items.length) {
      const item = this.items.pop();
      try {
        item?.dispose();
      } catch {
        // Teardown must never throw.
      }
    }
  }
}
