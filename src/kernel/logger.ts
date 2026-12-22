export type LogLevel = "trace" | "debug" | "info" | "warn" | "error";

export interface LogRecord {
  ts: string;
  level: LogLevel;
  scope: string;
  event: string;
  msg?: string;
  data?: Record<string, unknown>;
  pluginVersion?: string;
  zoteroVersion?: string;
}

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
};

export function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === "string" && value in LEVEL_WEIGHT;
}

export function shouldLog(configured: LogLevel, incoming: LogLevel): boolean {
  return LEVEL_WEIGHT[incoming] >= LEVEL_WEIGHT[configured];
}

/** Local calendar date as YYYYMMDD (used for daily log rotation). */
export function dateStamp(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

export function logFileName(date: Date = new Date(), prefix = "grouptab"): string {
  return `${prefix}-${dateStamp(date)}.log`;
}

/** NDJSON line: one JSON object per line, always newline-terminated. */
export function formatLogLine(record: LogRecord): string {
  return `${JSON.stringify(record)}\n`;
}

/**
 * Redact the data directory from strings before they reach log files or the
 * console. Titles and other user content are never logged by callers; this is
 * a second line of defence for paths.
 */
export function redactText(value: string, baseDir?: string): string {
  if (!baseDir) {
    return value;
  }
  const normalized = baseDir.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!normalized) {
    return value;
  }
  let redacted = value;
  for (const candidate of new Set([baseDir, normalized])) {
    for (const separator of ["\\", "/"]) {
      redacted = redacted.split(`${candidate}${separator}`).join("<data-dir>/");
    }
    redacted = redacted.split(candidate).join("<data-dir>");
  }
  return redacted;
}

export function sanitizeData(
  value: unknown,
  baseDir?: string,
  depth = 0,
): unknown {
  if (depth > 4) {
    return "<max-depth>";
  }
  if (typeof value === "string") {
    const redacted = redactText(value, baseDir);
    return redacted.length > 300 ? `${redacted.slice(0, 300)}…` : redacted;
  }
  if (typeof value === "number" || typeof value === "boolean" || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 30).map((item) => sanitizeData(item, baseDir, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (/title|token|cookie|password|secret/i.test(key)) {
        out[key] = "<redacted>";
      } else {
        out[key] = sanitizeData(item, baseDir, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export interface DailyFileWriterOptions {
  logDir: string;
  prefix?: string;
  /** Test seam for failures; defaults to Zotero.debug. */
  onError?: (message: string) => void;
}

/**
 * Serialized NDJSON appender with daily rotation. Some Gecko builds reject
 * append mode when the file does not exist yet, so the first write creates it
 * and later writes append.
 */
export class DailyFileWriter {
  private readonly logDir: string;
  private readonly prefix: string;
  private readonly onError: (message: string) => void;
  private writeChain: Promise<void> = Promise.resolve();
  private dirReady: Promise<void> | undefined;
  private failureCount = 0;

  constructor(options: DailyFileWriterOptions) {
    this.logDir = options.logDir;
    this.prefix = options.prefix ?? "grouptab";
    this.onError =
      options.onError ??
      ((message) => {
        try {
          Zotero.debug(message);
        } catch {
          // Ignore.
        }
        try {
          (globalThis as { dump?: (text: string) => void }).dump?.(`${message}\n`);
        } catch {
          // Ignore.
        }
      });
  }

  writeLine(line: string): void {
    this.writeChain = this.writeChain
      .then(() => this.append(line))
      .catch(() => undefined);
  }

  async flush(): Promise<void> {
    await this.writeChain;
  }

  private async append(line: string): Promise<void> {
    try {
      await this.ensureLogDir();
      const path = PathUtils.join(this.logDir, logFileName(new Date(), this.prefix));
      let exists = false;
      try {
        exists = await IOUtils.exists(path);
      } catch {
        exists = false;
      }
      if (exists) {
        try {
          await IOUtils.writeUTF8(path, line, { mode: "append" });
        } catch (appendError) {
          // If the file vanished between exists() and append, recreate it.
          if (await IOUtils.exists(path)) {
            throw appendError;
          }
          await IOUtils.writeUTF8(path, line);
        }
      } else {
        // Some Gecko builds reject append mode when the file does not exist yet.
        await IOUtils.writeUTF8(path, line);
      }
    } catch (error) {
      this.failureCount += 1;
      if (this.failureCount <= 3) {
        this.onError(`Group Tab log write failed: ${String(error)}`);
      }
    }
  }

  private ensureLogDir(): Promise<void> {
    if (this.dirReady) {
      return this.dirReady;
    }
    const created: Promise<void> = IOUtils.makeDirectory(this.logDir, {
      createAncestors: true,
      ignoreExisting: true,
    });
    this.dirReady = created;
    return created;
  }
}

export interface LoggerOptions {
  baseDir: string;
  logDir: string;
  level?: LogLevel;
  pluginVersion?: string;
  zoteroVersion?: string;
  memoryLimit?: number;
  /** Test seam; defaults to Zotero.debug. */
  consoleSink?: (line: string) => void;
}

export class Logger {
  private readonly baseDir: string;
  private readonly level: LogLevel;
  private readonly pluginVersion?: string;
  private readonly zoteroVersion?: string;
  private readonly memoryLimit: number;
  private readonly consoleSink: (line: string) => void;
  private readonly memory: LogRecord[] = [];
  private readonly writer: DailyFileWriter;

  constructor(options: LoggerOptions) {
    this.baseDir = options.baseDir;
    this.level = options.level ?? "info";
    this.pluginVersion = options.pluginVersion;
    this.zoteroVersion = options.zoteroVersion;
    this.memoryLimit = options.memoryLimit ?? 500;
    this.consoleSink = options.consoleSink ?? ((line) => Zotero.debug(line.trimEnd()));
    this.writer = new DailyFileWriter({ logDir: options.logDir, prefix: "grouptab" });
  }

  child(scope: string): ScopedLogger {
    return new ScopedLogger(this, scope);
  }

  recent(limit?: number): LogRecord[] {
    return limit ? this.memory.slice(-limit) : [...this.memory];
  }

  log(
    level: LogLevel,
    scope: string,
    event: string,
    msg?: string,
    data?: Record<string, unknown>,
  ): void {
    if (!shouldLog(this.level, level)) {
      return;
    }
    const record: LogRecord = {
      ts: new Date().toISOString(),
      level,
      scope,
      event,
    };
    if (msg !== undefined) {
      record.msg = msg;
    }
    if (data !== undefined) {
      record.data = sanitizeData(data, this.baseDir) as Record<string, unknown>;
    }
    if (this.pluginVersion) {
      record.pluginVersion = this.pluginVersion;
    }
    if (this.zoteroVersion) {
      record.zoteroVersion = this.zoteroVersion;
    }

    this.memory.push(record);
    if (this.memory.length > this.memoryLimit) {
      this.memory.shift();
    }

    const line = formatLogLine(record);
    try {
      this.consoleSink(line);
    } catch {
      // Console logging must never break the plugin.
    }

    this.writer.writeLine(line);
  }

  trace(event: string, msg?: string, data?: Record<string, unknown>): void {
    this.log("trace", "kernel", event, msg, data);
  }

  debug(event: string, msg?: string, data?: Record<string, unknown>): void {
    this.log("debug", "kernel", event, msg, data);
  }

  info(event: string, msg?: string, data?: Record<string, unknown>): void {
    this.log("info", "kernel", event, msg, data);
  }

  warn(event: string, msg?: string, data?: Record<string, unknown>): void {
    this.log("warn", "kernel", event, msg, data);
  }

  error(event: string, msg?: string, data?: Record<string, unknown>): void {
    this.log("error", "kernel", event, msg, data);
  }

  async flush(): Promise<void> {
    await this.writer.flush();
  }
}

export class ScopedLogger {
  constructor(
    private readonly logger: Logger,
    private readonly scope: string,
  ) {}

  trace(event: string, msg?: string, data?: Record<string, unknown>): void {
    this.logger.log("trace", this.scope, event, msg, data);
  }

  debug(event: string, msg?: string, data?: Record<string, unknown>): void {
    this.logger.log("debug", this.scope, event, msg, data);
  }

  info(event: string, msg?: string, data?: Record<string, unknown>): void {
    this.logger.log("info", this.scope, event, msg, data);
  }

  warn(event: string, msg?: string, data?: Record<string, unknown>): void {
    this.logger.log("warn", this.scope, event, msg, data);
  }

  error(event: string, msg?: string, data?: Record<string, unknown>): void {
    this.logger.log("error", this.scope, event, msg, data);
  }
}
