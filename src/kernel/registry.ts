import type {
  CommandContribution,
  ContributionKind,
  EventHookContribution,
  MenuContribution,
  MenuSurface,
  OwnedContribution,
  SettingsSectionContribution,
  SlotContribution,
  SlotId,
} from "./contracts";

const KIND_LIMIT = 200;

export interface RegistryOptions {
  onError?: (message: string, error?: unknown) => void;
}

/**
 * Central contribution registry. Every contribution carries an owner (feature
 * id) so a feature can be disabled without leaving stale commands/slots/menus.
 */
export class Registry {
  private readonly stores = new Map<ContributionKind, Map<string, OwnedContribution>>();
  private readonly onError: (message: string, error?: unknown) => void;

  constructor(options: RegistryOptions = {}) {
    this.onError = options.onError ?? (() => undefined);
  }

  register<K extends ContributionKind>(
    kind: K,
    owner: string,
    item: unknown,
  ): OwnedContribution {
    const id = (item as { id?: string })?.id;
    if (!id || typeof id !== "string") {
      throw new Error(`Contribution for '${kind}' requires a string id`);
    }
    const store = this.stores.get(kind) ?? new Map<string, OwnedContribution>();
    const existing = store.get(id);
    if (existing) {
      throw new Error(`Contribution '${kind}:${id}' is already registered by '${existing.owner}'`);
    }
    if (store.size >= KIND_LIMIT) {
      throw new Error(`Contribution limit (${KIND_LIMIT}) reached for '${kind}'`);
    }
    const owned = { ...(item as Record<string, unknown>), id, owner } as unknown as OwnedContribution;
    store.set(id, owned);
    this.stores.set(kind, store);
    return owned;
  }

  list<K extends ContributionKind>(kind: K): Array<OwnedContribution & Record<string, any>> {
    return [...(this.stores.get(kind)?.values() ?? [])] as Array<OwnedContribution & Record<string, any>>;
  }

  get<K extends ContributionKind>(
    kind: K,
    id: string,
  ): (OwnedContribution & Record<string, any>) | undefined {
    return this.stores.get(kind)?.get(id) as (OwnedContribution & Record<string, any>) | undefined;
  }

  has(kind: ContributionKind, id: string): boolean {
    return Boolean(this.stores.get(kind)?.has(id));
  }

  count(kind: ContributionKind): number {
    return this.stores.get(kind)?.size ?? 0;
  }

  counts(): Record<string, number> {
    const result: Record<string, number> = {};
    for (const [kind, store] of this.stores) {
      result[kind] = store.size;
    }
    return result;
  }

  unregister(kind: ContributionKind, id: string): boolean {
    const store = this.stores.get(kind);
    if (!store) {
      return false;
    }
    const removed = store.delete(id);
    if (!store.size) {
      this.stores.delete(kind);
    }
    return removed;
  }

  unregisterOwner(owner: string): void {
    for (const [kind, store] of [...this.stores]) {
      for (const [id, item] of [...store]) {
        if (item.owner === owner) {
          store.delete(id);
        }
      }
      if (!store.size) {
        this.stores.delete(kind);
      }
    }
  }

  commands(): Array<OwnedContribution & CommandContribution> {
    return this.list("commands") as Array<OwnedContribution & CommandContribution>;
  }

  menus(surface?: MenuSurface): Array<OwnedContribution & MenuContribution> {
    const items = this.list("menus") as Array<OwnedContribution & MenuContribution>;
    const filtered = surface ? items.filter((item) => item.surface === surface) : items;
    return filtered.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }

  slots(slot?: SlotId): Array<OwnedContribution & SlotContribution> {
    const items = this.list("slots") as Array<OwnedContribution & SlotContribution>;
    const filtered = slot ? items.filter((item) => item.slot === slot) : items;
    return filtered.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }

  events(): Array<OwnedContribution & EventHookContribution> {
    return this.list("events") as Array<OwnedContribution & EventHookContribution>;
  }

  settingsSections(): Array<OwnedContribution & SettingsSectionContribution> {
    return (this.list("settingsSections") as Array<OwnedContribution & SettingsSectionContribution>).sort(
      (a, b) => (a.order ?? 0) - (b.order ?? 0),
    );
  }

  /** Generic registration for future contribution points (rules, exporters...). */
  registerGeneric(kind: Exclude<ContributionKind, "commands" | "menus" | "slots" | "events">, owner: string, item: { id: string; [key: string]: unknown }): OwnedContribution {
    try {
      return this.register(kind, owner, item);
    } catch (error) {
      this.onError(`Failed to register ${kind}:${item.id}`, error);
      throw error;
    }
  }

  clear(): void {
    this.stores.clear();
  }
}
