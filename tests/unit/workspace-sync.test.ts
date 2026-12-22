import { describe, expect, it } from "vitest";
import type { FeatureStorage } from "../../src/kernel/contracts";
import { EventBus } from "../../src/kernel/event-bus";
import { createTestLogger } from "../helpers/fakes";
import type { Workspace, WorkspaceService } from "../../src/features/workspaces/service";
import type { WorkspaceSyncAdapter, SyncRemoteFile } from "../../src/features/workspace-sync/adapter";
import {
  DEFAULT_WORKSPACE_SYNC_DATA,
  WorkspaceSyncService,
  workspaceHash,
  type WorkspaceSyncData,
} from "../../src/features/workspace-sync/service";

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function makeStorage<T>(initial: T): FeatureStorage<T> {
  let value = clone(initial);
  return {
    get: () => clone(value),
    update: async (mutator) => {
      const draft = clone(value);
      const result = mutator(draft);
      value = clone((result === undefined ? draft : result) as T);
      return clone(value);
    },
    subscribe: () => ({ dispose: () => undefined }),
  };
}

function makeWorkspace(id: string, name: string): Workspace {
  return {
    id,
    name,
    createdAt: 1,
    updatedAt: 2,
    groups: [
      {
        name: "Reading",
        color: "blue",
        collapsed: false,
        locked: false,
        order: 0,
        tabs: [{ kind: "reader", itemID: 100, title: "Paper", order: 0 }],
      },
    ],
  };
}

class StubWorkspaces {
  items = new Map<string, Workspace>();
  list(): Workspace[] {
    return [...this.items.values()].map(clone);
  }
  get(id: string): Workspace | undefined {
    const item = this.items.get(id);
    return item ? clone(item) : undefined;
  }
  async putSynced(workspace: Workspace): Promise<void> {
    this.items.set(workspace.id, clone(workspace));
  }
  async removeSynced(id: string): Promise<void> {
    this.items.delete(id);
  }
}

interface Device {
  service: WorkspaceSyncService;
  workspaces: StubWorkspaces;
  storage: FeatureStorage<WorkspaceSyncData>;
}

function makeDevice(
  shared: { file: SyncRemoteFile | null },
  folder: string,
): Device {
  const workspaces = new StubWorkspaces();
  const storage = makeStorage<WorkspaceSyncData>({
    ...clone(DEFAULT_WORKSPACE_SYNC_DATA),
    folder,
    deviceId: folder,
  });
  const adapter: WorkspaceSyncAdapter = {
    id: "memory",
    read: async () => (shared.file ? clone(shared.file) : null),
    write: async (file) => {
      shared.file = clone(file);
    },
  };
  const service = new WorkspaceSyncService({
    storage,
    workspaces: workspaces as unknown as WorkspaceService,
    events: new EventBus(),
    logger: createTestLogger().child("sync"),
    l10n: {
      t: (key) =>
        key === "grouptab-sync-conflict-copy-suffix" ? "conflict copy" : key,
    },
    adapterFactory: () => adapter,
  });
  return { service, workspaces, storage };
}

describe("workspace directory sync", () => {
  it("pushes, pulls and deletes workspaces through the shared file", async () => {
    const shared: { file: SyncRemoteFile | null } = { file: null };
    const a = makeDevice(shared, "same-folder");
    const b = makeDevice(shared, "same-folder");
    a.workspaces.items.set("ws1", makeWorkspace("ws1", "A v1"));

    const first = await a.service.syncNow();
    expect(first).toMatchObject({ pushed: 1, pulled: 0, conflicts: 0 });
    expect(shared.file?.workspaces.ws1?.workspace.name).toBe("A v1");

    // Device B has no base yet and pulls the new workspace.
    const second = await b.service.syncNow();
    expect(second).toMatchObject({ pulled: 1, pushed: 0, conflicts: 0 });
    expect(b.workspaces.get("ws1")?.name).toBe("A v1");

    // B edits it; A pulls the edit on the next sync.
    const edited = makeWorkspace("ws1", "B v2");
    b.workspaces.items.set("ws1", edited);
    const third = await b.service.syncNow();
    expect(third.pushed).toBe(1);
    const fourth = await a.service.syncNow();
    expect(fourth.pulled).toBe(1);
    expect(a.workspaces.get("ws1")?.name).toBe("B v2");

    // A deletes locally; the deletion travels as a tombstone.
    a.workspaces.items.delete("ws1");
    const fifth = await a.service.syncNow();
    expect(fifth.deleted).toBe(1);
    expect(shared.file?.tombstones.ws1).toBeTruthy();
    const sixth = await b.service.syncNow();
    expect(sixth.deleted).toBe(1);
    expect(b.workspaces.get("ws1")).toBeUndefined();
  });

  it("surfaces a real conflict without overwriting either side, then resolves with both kept", async () => {
    const shared: { file: SyncRemoteFile | null } = { file: null };
    const a = makeDevice(shared, "same-folder");
    const b = makeDevice(shared, "same-folder");
    a.workspaces.items.set("ws1", makeWorkspace("ws1", "Base"));
    await a.service.syncNow();
    await b.service.syncNow();

    a.workspaces.items.set("ws1", makeWorkspace("ws1", "A changed"));
    b.workspaces.items.set("ws1", makeWorkspace("ws1", "B changed"));
    const aPush = await a.service.syncNow();
    expect(aPush.pushed).toBe(1);
    const conflict = await b.service.syncNow();
    expect(conflict.conflicts).toBe(1);
    expect(conflict.pushed).toBe(0);
    expect(conflict.pulled).toBe(0);
    expect(b.workspaces.get("ws1")?.name).toBe("B changed");
    expect(shared.file?.workspaces.ws1?.workspace.name).toBe("A changed");
    expect(b.service.status().conflicts[0]?.kind).toBe("both-modified");

    await b.service.resolveConflict("ws1", "both");
    expect(b.service.status().conflicts).toHaveLength(0);
    expect(b.workspaces.get("ws1")?.name).toBe("B changed");
    const copies = [...b.workspaces.items.values()].filter((item) => item.id !== "ws1");
    expect(copies).toHaveLength(1);
    expect(copies[0]!.name).toContain("A changed");
    expect(copies[0]!.name).toContain("conflict copy");
    expect(shared.file?.workspaces.ws1?.workspace.name).toBe("B changed");
    expect(shared.file?.workspaces[copies[0]!.id]?.workspace.name).toBe(copies[0]!.name);

    // Device A receives the resolved main workspace and the conflict copy.
    const aNext = await a.service.syncNow();
    expect(aNext.pulled).toBeGreaterThanOrEqual(1);
    expect(a.workspaces.get("ws1")?.name).toBe("B changed");
    expect(a.workspaces.items.size).toBe(2);
  });

  it("fingerprints ignore updatedAt and change with content", () => {
    const one = makeWorkspace("ws1", "Name");
    const two = { ...makeWorkspace("ws1", "Name"), updatedAt: 999 };
    expect(workspaceHash(one)).toBe(workspaceHash(two));
    expect(workspaceHash({ ...one, name: "Other" })).not.toBe(workspaceHash(one));
  });
});
