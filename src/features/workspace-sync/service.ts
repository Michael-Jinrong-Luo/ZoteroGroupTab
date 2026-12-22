import type { FeatureStorage } from "../../kernel/contracts";
import type { EventBus } from "../../kernel/event-bus";
import type { ScopedLogger } from "../../kernel/logger";
import type { Workspace, WorkspaceService } from "../workspaces/service";
import {
  DirectorySyncAdapter,
  emptyRemoteFile,
  type SyncRemoteFile,
  type WorkspaceSyncAdapter,
} from "./adapter";

export type SyncConflictKind =
  | "both-modified"
  | "local-deleted-remote-modified"
  | "remote-deleted-local-modified";

export interface SyncConflict {
  workspaceId: string;
  name: string;
  kind: SyncConflictKind;
  local?: Workspace;
  remote?: Workspace;
  localHash?: string;
  remoteHash?: string;
  baseHash?: string;
  remoteRev?: number;
  detectedAt: number;
}

export interface SyncBaseEntry {
  hash: string;
  rev: number;
}

export interface SyncSummary {
  pulled: number;
  pushed: number;
  merged: number;
  deleted: number;
  conflicts: number;
}

export interface WorkspaceSyncData {
  folder: string;
  deviceId: string;
  base: Record<string, SyncBaseEntry>;
  conflicts: SyncConflict[];
  lastSyncAt?: number;
  lastSummary?: SyncSummary;
}

export const DEFAULT_WORKSPACE_SYNC_DATA: WorkspaceSyncData = {
  folder: "",
  deviceId: "",
  base: {},
  conflicts: [],
};

export interface WorkspaceSyncServiceOptions {
  storage: FeatureStorage<WorkspaceSyncData>;
  workspaces: WorkspaceService;
  events: EventBus;
  logger: ScopedLogger;
  l10n: { t(key: string, vars?: Record<string, unknown>): string };
  now?: () => number;
  adapterFactory?: (folder: string) => WorkspaceSyncAdapter;
}

export interface SyncNowResult extends SyncSummary {
  folder: string;
  at: number;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function canonicalize(value: any): any {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === "object") {
    const out: Record<string, any> = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value;
}

function hashString(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Stable content fingerprint: updatedAt is intentionally excluded. */
export function workspaceHash(workspace: Workspace): string {
  const copy: any = { ...(workspace as any) };
  delete copy.updatedAt;
  return hashString(JSON.stringify(canonicalize(copy)));
}

function randomId(prefix: string): string {
  try {
    const cryptoObj = (globalThis as any).crypto;
    if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
      return `${prefix}-${cryptoObj.randomUUID()}`;
    }
  } catch {
    // Fall through.
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function maxRev(...values: Array<number | undefined>): number {
  return values.reduce<number>((max, value) => Math.max(max, value ?? 0), 0);
}

/**
 * Two-way directory workspace sync. The merge is a three-way comparison using
 * the last-synced fingerprints stored in `base`: only-local changes are
 * pushed, only-remote changes are pulled, and true conflicts are surfaced
 * without overwriting either side. Deletions travel as revisioned tombstones.
 */
export class WorkspaceSyncService {
  private readonly deps: WorkspaceSyncServiceOptions;
  private readonly now: () => number;
  private readonly adapterFactory: (folder: string) => WorkspaceSyncAdapter;

  constructor(deps: WorkspaceSyncServiceOptions) {
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
    this.adapterFactory =
      deps.adapterFactory ?? ((folder: string) => new DirectorySyncAdapter(folder));
  }

  status(): WorkspaceSyncData {
    return clone(this.deps.storage.get());
  }

  async setFolder(folder: string): Promise<WorkspaceSyncData> {
    const next = String(folder ?? "").trim();
    const current = this.deps.storage.get();
    await this.deps.storage.update((draft) => {
      if (!draft.deviceId) {
        draft.deviceId = randomId("dev");
      }
      if (draft.folder !== next) {
        draft.folder = next;
        draft.base = {};
        draft.conflicts = [];
        draft.lastSyncAt = undefined;
        draft.lastSummary = undefined;
      }
    });
    this.deps.logger.info("sync.folder_set", "Workspace sync folder updated", {
      folder: next,
      changed: current.folder !== next,
    });
    return this.status();
  }

  private getAdapter(): WorkspaceSyncAdapter {
    const folder = this.deps.storage.get().folder;
    if (!folder) {
      throw new Error(this.deps.l10n.t("grouptab-sync-not-configured"));
    }
    return this.adapterFactory(folder);
  }

  async syncNow(): Promise<SyncNowResult> {
    const data = this.deps.storage.get();
    const adapter = this.getAdapter();
    const remote = (await adapter.read()) ?? emptyRemoteFile();
    const now = this.now();
    const localList = this.deps.workspaces.list();
    const localMap = new Map(localList.map((workspace) => [workspace.id, clone(workspace)]));
    const nextBase: Record<string, SyncBaseEntry> = { ...data.base };
    const conflicts: SyncConflict[] = [];
    let pulled = 0;
    let pushed = 0;
    let merged = 0;
    let deleted = 0;
    let remoteDirty = false;

    const ids = new Set([
      ...localMap.keys(),
      ...Object.keys(remote.workspaces),
      ...Object.keys(remote.tombstones),
      ...Object.keys(data.base),
    ]);

    for (const id of ids) {
      // Normalize a malformed both-tombstone-and-workspace state by revision.
      if (remote.tombstones[id]) {
        const entry = remote.workspaces[id];
        if (entry && entry.rev > remote.tombstones[id]!.rev) {
          delete remote.tombstones[id];
          remoteDirty = true;
        } else if (entry) {
          delete remote.workspaces[id];
          remoteDirty = true;
        }
      }

      const local = localMap.get(id);
      const localHash = local ? workspaceHash(local) : undefined;
      const entry = remote.workspaces[id];
      const tomb = remote.tombstones[id];
      const base = data.base[id];
      const remoteHash = entry ? workspaceHash(entry.workspace) : undefined;

      if (tomb) {
        if (!local) {
          delete nextBase[id];
          continue;
        }
        if (localHash !== base?.hash) {
          conflicts.push({
            workspaceId: id,
            name: local.name,
            kind: "remote-deleted-local-modified",
            local: clone(local),
            localHash,
            baseHash: base?.hash,
            remoteRev: tomb.rev,
            detectedAt: now,
          });
        } else {
          await this.deps.workspaces.removeSynced(id);
          delete nextBase[id];
          deleted += 1;
        }
        continue;
      }

      if (!local) {
        if (!entry) {
          delete nextBase[id];
          continue;
        }
        if (!base) {
          // This device has never seen the workspace and has no local copy:
          // it's a new remote workspace, so pull it.
          await this.deps.workspaces.putSynced(clone(entry.workspace));
          nextBase[id] = { hash: remoteHash!, rev: entry.rev };
          pulled += 1;
          continue;
        }
        if (base && remoteHash !== base.hash) {
          conflicts.push({
            workspaceId: id,
            name: entry.workspace.name,
            kind: "local-deleted-remote-modified",
            remote: clone(entry.workspace),
            remoteHash,
            baseHash: base.hash,
            remoteRev: entry.rev,
            detectedAt: now,
          });
        } else {
          remote.tombstones[id] = {
            deletedAt: now,
            rev: maxRev(entry.rev, base?.rev) + 1,
          };
          delete remote.workspaces[id];
          delete nextBase[id];
          remoteDirty = true;
          deleted += 1;
        }
        continue;
      }

      if (!entry) {
        const rev = maxRev(base?.rev) + 1;
        remote.workspaces[id] = {
          workspace: clone(local),
          rev,
          hash: localHash!,
          updatedAt: now,
        };
        nextBase[id] = { hash: localHash!, rev };
        remoteDirty = true;
        pushed += 1;
        continue;
      }

      if (localHash === remoteHash) {
        nextBase[id] = { hash: localHash!, rev: entry.rev };
        merged += 1;
        continue;
      }

      if (base?.hash === localHash) {
        await this.deps.workspaces.putSynced(clone(entry.workspace));
        nextBase[id] = { hash: remoteHash!, rev: entry.rev };
        pulled += 1;
        continue;
      }

      if (base?.hash === remoteHash) {
        const rev = entry.rev + 1;
        remote.workspaces[id] = {
          workspace: clone(local),
          rev,
          hash: localHash!,
          updatedAt: now,
        };
        nextBase[id] = { hash: localHash!, rev };
        remoteDirty = true;
        pushed += 1;
        continue;
      }

      conflicts.push({
        workspaceId: id,
        name: local.name,
        kind: "both-modified",
        local: clone(local),
        remote: clone(entry.workspace),
        localHash,
        remoteHash,
        baseHash: base?.hash,
        remoteRev: entry.rev,
        detectedAt: now,
      });
    }

    if (remoteDirty) {
      remote.updatedAt = now;
      remote.deviceId = data.deviceId || randomId("dev");
      await adapter.write(remote);
    }

    const summary: SyncSummary = {
      pulled,
      pushed,
      merged,
      deleted,
      conflicts: conflicts.length,
    };
    const folder = data.folder;
    await this.deps.storage.update((draft) => {
      if (!draft.deviceId) {
        draft.deviceId = randomId("dev");
      }
      draft.base = nextBase;
      draft.conflicts = conflicts;
      draft.lastSyncAt = now;
      draft.lastSummary = summary;
    });
    this.deps.logger.info("sync.completed", "Workspace sync completed", {
      folder,
      ...summary,
    });
    await this.deps.events.emit("workspace-sync:completed", {
      folder,
      ...summary,
      at: now,
    });
    return { ...summary, folder, at: now };
  }

  async resolveConflict(
    workspaceId: string,
    choice: "local" | "remote" | "both",
  ): Promise<void> {
    const data = this.deps.storage.get();
    const conflict = data.conflicts.find((item) => item.workspaceId === workspaceId);
    if (!conflict) {
      throw new Error("Sync conflict not found");
    }
    const adapter = this.getAdapter();
    const remote = (await adapter.read()) ?? emptyRemoteFile();
    const now = this.now();
    const nextBase: Record<string, SyncBaseEntry> = { ...data.base };
    const remoteEntry = remote.workspaces[workspaceId];
    const tomb = remote.tombstones[workspaceId];
    let remoteDirty = false;

    if (choice === "local") {
      if (conflict.kind === "local-deleted-remote-modified") {
        const rev = maxRev(remoteEntry?.rev, tomb?.rev, data.base[workspaceId]?.rev, conflict.remoteRev) + 1;
        remote.tombstones[workspaceId] = { deletedAt: now, rev };
        delete remote.workspaces[workspaceId];
        delete nextBase[workspaceId];
      } else {
        const local = this.deps.workspaces.get(workspaceId);
        if (!local) {
          throw new Error("Local workspace no longer exists");
        }
        const rev = maxRev(remoteEntry?.rev, tomb?.rev, data.base[workspaceId]?.rev, conflict.remoteRev) + 1;
        remote.workspaces[workspaceId] = {
          workspace: clone(local),
          rev,
          hash: workspaceHash(local),
          updatedAt: now,
        };
        delete remote.tombstones[workspaceId];
        nextBase[workspaceId] = { hash: workspaceHash(local), rev };
      }
      remoteDirty = true;
    } else if (choice === "remote") {
      if (conflict.kind === "remote-deleted-local-modified") {
        await this.deps.workspaces.removeSynced(workspaceId);
        delete nextBase[workspaceId];
      } else if (conflict.remote) {
        await this.deps.workspaces.putSynced(clone(conflict.remote));
        nextBase[workspaceId] = {
          hash: workspaceHash(conflict.remote),
          rev: maxRev(conflict.remoteRev, remoteEntry?.rev),
        };
      } else {
        await this.deps.workspaces.removeSynced(workspaceId);
        delete nextBase[workspaceId];
      }
    } else {
      if (!conflict.remote) {
        throw new Error("No remote version to keep");
      }
      const local = this.deps.workspaces.get(workspaceId) ?? conflict.local;
      if (!local) {
        throw new Error("No local version to keep");
      }
      const copy = clone(conflict.remote);
      copy.id = randomId("ws-conflict");
      copy.name = `${copy.name} (${this.deps.l10n.t("grouptab-sync-conflict-copy-suffix")})`;
      copy.updatedAt = now;
      await this.deps.workspaces.putSynced(copy);
      const copyHash = workspaceHash(copy);
      remote.workspaces[copy.id] = {
        workspace: clone(copy),
        rev: 1,
        hash: copyHash,
        updatedAt: now,
      };
      nextBase[copy.id] = { hash: copyHash, rev: 1 };
      const rev = maxRev(remoteEntry?.rev, tomb?.rev, data.base[workspaceId]?.rev, conflict.remoteRev) + 1;
      remote.workspaces[workspaceId] = {
        workspace: clone(local),
        rev,
        hash: workspaceHash(local),
        updatedAt: now,
      };
      delete remote.tombstones[workspaceId];
      nextBase[workspaceId] = { hash: workspaceHash(local), rev };
      remoteDirty = true;
    }

    if (remoteDirty) {
      remote.updatedAt = now;
      remote.deviceId = data.deviceId || randomId("dev");
      await adapter.write(remote);
    }
    await this.deps.storage.update((draft) => {
      draft.base = nextBase;
      draft.conflicts = draft.conflicts.filter((item) => item.workspaceId !== workspaceId);
    });
    this.deps.logger.info("sync.conflict_resolved", "Workspace sync conflict resolved", {
      workspaceId,
      choice,
    });
    await this.deps.events.emit("workspace-sync:resolved", { workspaceId, choice });
  }
}
