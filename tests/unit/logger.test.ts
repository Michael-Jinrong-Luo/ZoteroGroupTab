import { describe, expect, it } from "vitest";
import {
  Logger,
  dateStamp,
  formatLogLine,
  logFileName,
  sanitizeData,
  shouldLog,
  type LogRecord,
} from "../../src/kernel/logger";

describe("logger formatting", () => {
  it("writes one newline-terminated JSON object per record", () => {
    const record: LogRecord = {
      ts: "2026-12-21T14:00:00.000Z",
      level: "info",
      scope: "m0",
      event: "app.start",
      data: { count: 2 },
    };
    const line = formatLogLine(record);
    expect(line.endsWith("\n")).toBe(true);
    expect(line.split("\n")).toHaveLength(2);
    expect(JSON.parse(line)).toEqual(record);
  });

  it("filters by configured level", () => {
    expect(shouldLog("info", "debug")).toBe(false);
    expect(shouldLog("info", "info")).toBe(true);
    expect(shouldLog("debug", "trace")).toBe(false);
    expect(shouldLog("error", "error")).toBe(true);
  });

  it("uses local calendar dates for daily rotation", () => {
    const date = new Date(2026, 11, 21, 23, 59, 59);
    expect(dateStamp(date)).toBe("20261221");
    expect(logFileName(date)).toBe("grouptab-20261221.log");
  });

  it("redacts data directory, titles, and secrets from log data", () => {
    const result = sanitizeData(
      {
        dataDir: "C:\\Users\\alice\\Zotero\\group-tab",
        title: "A private paper title",
        nested: { path: "C:\\Users\\alice\\Zotero\\group-tab\\state.json", count: 3 },
        token: "abc",
      },
      "C:\\Users\\alice\\Zotero\\group-tab",
    ) as Record<string, any>;

    expect(result.dataDir).toBe("<data-dir>");
    expect(result.title).toBe("<redacted>");
    expect(result.token).toBe("<redacted>");
    expect(result.nested.path).toBe("<data-dir>/state.json");
    expect(result.nested.count).toBe(3);
  });
});

describe("logger file sink", () => {
  it("creates the daily file on first write and appends afterwards", async () => {
    const files = new Map<string, string>();
    const g = globalThis as Record<string, any>;
    const previous = { PathUtils: g.PathUtils, IOUtils: g.IOUtils };
    const calls: Array<{ path: string; mode?: string }> = [];

    g.PathUtils = { join: (...parts: string[]) => parts.join("/") };
    g.IOUtils = {
      exists: async (path: string) => files.has(path),
      makeDirectory: async () => undefined,
      writeUTF8: async (path: string, data: string, options?: { mode?: string }) => {
        calls.push({ path, mode: options?.mode });
        if (options?.mode === "append") {
          if (!files.has(path)) {
            throw new Error("NS_ERROR_FILE_NOT_FOUND");
          }
          files.set(path, `${files.get(path)}${data}`);
        } else {
          files.set(path, data);
        }
      },
    };

    try {
      const logger = new Logger({
        baseDir: "C:/data/group-tab",
        logDir: "C:/data/group-tab/logs",
        consoleSink: () => undefined,
      });
      const scoped = logger.child("test");
      scoped.info("first", "hello", { dataDir: "C:/data/group-tab/state.json" });
      scoped.warn("second");
      await logger.flush();

      const path = `C:/data/group-tab/logs/${logFileName()}`;
      expect(calls[0]).toEqual({ path, mode: undefined });
      expect(calls[1]).toEqual({ path, mode: "append" });
      const lines = (files.get(path) ?? "").trim().split("\n").map((line) => JSON.parse(line));
      expect(lines).toHaveLength(2);
      expect(lines[0].event).toBe("first");
      expect(lines[0].data.dataDir).toBe("<data-dir>/state.json");
      expect(lines[1].event).toBe("second");
    } finally {
      g.PathUtils = previous.PathUtils;
      g.IOUtils = previous.IOUtils;
    }
  });
});
