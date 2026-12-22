import { DailyFileWriter, redactText } from "./logger";

export interface AuditEntry {
  ts: string;
  opId: string;
  action: string;
  targetType: string;
  targetId: string | null;
  summary: string;
  ok: boolean;
}

export interface AuditLogOptions {
  logDir: string;
  baseDir: string;
  memoryLimit?: number;
}

/**
 * User-visible operation log, stored separately from diagnostic logs so
 * "what did the user do" can be reviewed and exported independently.
 */
export class AuditLog {
  private readonly baseDir: string;
  private readonly memoryLimit: number;
  private readonly memory: AuditEntry[] = [];
  private readonly writer: DailyFileWriter;

  constructor(options: AuditLogOptions) {
    this.baseDir = options.baseDir;
    this.memoryLimit = options.memoryLimit ?? 200;
    this.writer = new DailyFileWriter({ logDir: options.logDir, prefix: "audit" });
  }

  append(entry: Omit<AuditEntry, "ts"> & { ts?: string }): AuditEntry {
    const record: AuditEntry = {
      ts: entry.ts ?? new Date().toISOString(),
      opId: entry.opId,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      summary: redactText(entry.summary, this.baseDir),
      ok: entry.ok,
    };
    this.memory.push(record);
    if (this.memory.length > this.memoryLimit) {
      this.memory.shift();
    }
    this.writer.writeLine(`${JSON.stringify(record)}\n`);
    return record;
  }

  recent(limit?: number): AuditEntry[] {
    return limit ? this.memory.slice(-limit) : [...this.memory];
  }

  async flush(): Promise<void> {
    await this.writer.flush();
  }
}
