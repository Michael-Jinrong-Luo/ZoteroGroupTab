import type { Workspace } from "../workspaces/service";

export interface SyncRemoteWorkspace {
  workspace: Workspace;
  /** Per-workspace monotonic revision (incremented on every push / merge). */
  rev: number;
  /** Content fingerprint (excluding volatile timestamps). */
  hash: string;
  updatedAt: number;
}

export interface SyncTombstone {
  deletedAt: number;
  rev: number;
}

/**
 * One directory holds a single merged workspace-sync file. Using one file
 * keeps the protocol simple and reviewable; the service does the three-way
 * merge and writes the merged result back.
 */
export interface SyncRemoteFile {
  kind: "grouptab-workspace-sync";
  formatVersion: 1;
  updatedAt: number;
  deviceId?: string;
  workspaces: Record<string, SyncRemoteWorkspace>;
  tombstones: Record<string, SyncTombstone>;
}

export function emptyRemoteFile(): SyncRemoteFile {
  return {
    kind: "grouptab-workspace-sync",
    formatVersion: 1,
    updatedAt: 0,
    workspaces: {},
    tombstones: {},
  };
}

export interface WorkspaceSyncAdapter {
  readonly id: string;
  /** Returns null when no sync file exists yet. Throws on invalid content. */
  read(): Promise<SyncRemoteFile | null>;
  write(file: SyncRemoteFile): Promise<void>;
}

export const SYNC_FILE_NAME = "workspace-sync.json";

/** User-chosen-directory adapter (the first M4 sync transport). */
export class DirectorySyncAdapter implements WorkspaceSyncAdapter {
  readonly id = "directory";
  private readonly folder: string;

  constructor(folder: string) {
    this.folder = folder;
  }

  private get path(): string {
    const pathUtils = (globalThis as any).PathUtils;
    if (!pathUtils?.join) {
      throw new Error("PathUtils is unavailable");
    }
    return pathUtils.join(this.folder, SYNC_FILE_NAME);
  }

  async read(): Promise<SyncRemoteFile | null> {
    const io = (globalThis as any).IOUtils;
    if (!io) {
      throw new Error("IOUtils is unavailable");
    }
    const path = this.path;
    if (!(await io.exists(path))) {
      return null;
    }
    const text = await io.readUTF8(path);
    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("Workspace sync file is not valid JSON");
    }
    if (
      !parsed ||
      parsed.kind !== "grouptab-workspace-sync" ||
      parsed.formatVersion !== 1 ||
      typeof parsed.workspaces !== "object" ||
      !parsed.workspaces ||
      typeof parsed.tombstones !== "object" ||
      !parsed.tombstones
    ) {
      throw new Error("Workspace sync file has an unexpected format");
    }
    return parsed as SyncRemoteFile;
  }

  async write(file: SyncRemoteFile): Promise<void> {
    const io = (globalThis as any).IOUtils;
    if (!io) {
      throw new Error("IOUtils is unavailable");
    }
    await io.makeDirectory(this.folder, { createAncestors: true, ignoreExisting: true });
    await io.writeUTF8(this.path, `${JSON.stringify(file, null, 2)}\n`);
  }
}
