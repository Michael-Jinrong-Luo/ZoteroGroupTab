import type { CoreState, Group, TabBinding, WindowId } from "./types";

export class InvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvariantError";
  }
}

/** Validates cross-references before a state mutation is committed. */
export function assertValidCoreState(core: CoreState): void {
  for (const [windowId, byTab] of Object.entries(core.bindings)) {
    for (const [tabId, binding] of Object.entries(byTab)) {
      if (!core.groups[binding.groupId]) {
        throw new InvariantError(
          `Binding ${windowId}/${tabId} references missing group ${binding.groupId}`,
        );
      }
      if (binding.tabId !== tabId) {
        throw new InvariantError(`Binding key ${tabId} does not match tabId ${binding.tabId}`);
      }
    }
  }
  for (const group of Object.values(core.groups)) {
    if (!group.name.trim()) {
      throw new InvariantError(`Group ${group.id} has an empty name`);
    }
    if (group.parentId === group.id) {
      throw new InvariantError(`Group ${group.id} cannot be its own parent`);
    }
  }
}

/** Renumbers groups to 0..n-1 while preserving relative order. */
export function normalizeGroupOrders(groups: Record<string, Group>): void {
  const sorted = Object.values(groups).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  sorted.forEach((group, index) => {
    group.order = index;
  });
}

/** Renumbers bindings of one group within one window to 0..n-1. */
export function normalizeBindingOrders(bindings: Record<string, TabBinding>, groupId: string): void {
  const members = Object.values(bindings)
    .filter((binding) => binding.groupId === groupId)
    .sort((a, b) => a.order - b.order || a.boundAt - b.boundAt);
  members.forEach((binding, index) => {
    binding.order = index;
  });
}

export function nextGroupOrder(core: CoreState): number {
  return Object.values(core.groups).reduce((max, group) => Math.max(max, group.order), -1) + 1;
}

export function nextBindingOrder(bindings: Record<string, TabBinding>, groupId: string): number {
  return (
    Object.values(bindings)
      .filter((binding) => binding.groupId === groupId)
      .reduce((max, binding) => Math.max(max, binding.order), -1) + 1
  );
}

export function windowBindings(core: CoreState, windowId: WindowId): Record<string, TabBinding> {
  return core.bindings[windowId] ?? {};
}
