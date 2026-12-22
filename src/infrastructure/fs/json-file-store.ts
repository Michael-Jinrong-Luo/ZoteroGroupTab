import type { StateLoadResult, StatePersistencePort } from "../../core/ports";
import type { StateFile } from "../../core/domain/types";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Atomic JSON state storage under <data-dir>/group-tab:
 *   state.json      current state
 *   state.bak.json  previous successfully saved state
 *   state.json.tmp  in-flight write
 *   snapshots/      point-in-time copies
 * Never touches zotero.sqlite.
 */
export class JsonFileStore implements StatePersistencePort {
  readonly baseDir: string;
  readonly statePath: string;
  readonly backupPath: string;
  readonly tmpPath: string;
  readonly snapshotDir: string;

  constructor(baseDir: string) {
    this.baseDir = baseDir;
    this.statePath = PathUtils.join(baseDir, "state.json");
    this.backupPath = PathUtils.join(baseDir, "state.bak.json");
    this.tmpPath = PathUtils.join(baseDir, "state.json.tmp");
    this.snapshotDir = PathUtils.join(baseDir, "snapshots");
  }

  async load(): Promise<StateLoadResult> {
    let mainError: string | undefined;
    const mainExists = await safeExists(this.statePath);
    if (mainExists) {
      try {
        const text = await IOUtils.readUTF8(this.statePath);
        return { data: JSON.parse(text), source: "main" };
      } catch (error) {
        mainError = `state.json unreadable: ${errorText(error)}`;
      }
    }

    const backupExists = await safeExists(this.backupPath);
    if (backupExists) {
      try {
        const text = await IOUtils.readUTF8(this.backupPath);
        return { data: JSON.parse(text), source: "backup", ...(mainError ? { error: mainError } : {}) };
      } catch (error) {
        const backupError = `state.bak.json unreadable: ${errorText(error)}`;
        return {
          data: null,
          source: "none",
          error: mainError ? `${mainError}; ${backupError}` : backupError,
        };
      }
    }

    if (mainError) {
      return { data: null, source: "none", error: mainError };
    }
    return { data: null, source: "none" };
  }

  async save(state: StateFile): Promise<void> {
    await IOUtils.makeDirectory(this.baseDir, { createAncestors: true, ignoreExisting: true });
    const text = `${JSON.stringify(state, null, 2)}\n`;
    await IOUtils.writeUTF8(this.tmpPath, text);

    if (await safeExists(this.statePath)) {
      try {
        const previous = await IOUtils.readUTF8(this.statePath);
        await IOUtils.writeUTF8(this.backupPath, previous);
      } catch {
        // A missing/unreadable previous file must not block the new save.
      }
    }

    try {
      await IOUtils.move(this.tmpPath, this.statePath, { noOverwrite: false });
    } catch (error) {
      // Some platforms refuse to replace an existing target; fall back to a
      // direct overwrite, which is still safer than dropping the save.
      try {
        await IOUtils.writeUTF8(this.statePath, text);
        await IOUtils.remove(this.tmpPath, { ignoreAbsent: true });
      } catch {
        throw error;
      }
    }
  }

  async snapshot(kind: string, id: string, data: unknown): Promise<string | null> {
    try {
      await IOUtils.makeDirectory(this.snapshotDir, { createAncestors: true, ignoreExisting: true });
      const safeId = id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64) || "snapshot";
      const name = `${Date.now()}-${kind}-${safeId}.json`;
      const target = PathUtils.join(this.snapshotDir, name);
      await IOUtils.writeUTF8(target, `${JSON.stringify(data, null, 2)}\n`);
      return target;
    } catch {
      return null;
    }
  }
}

async function safeExists(path: string): Promise<boolean> {
  try {
    return await IOUtils.exists(path);
  } catch {
    return false;
  }
}
