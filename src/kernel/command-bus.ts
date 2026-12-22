import type { AuditLog } from "./audit";
import type {
  Capabilities,
  CommandContribution,
  CommandResult,
  CommandRunContext,
  L10n,
} from "./contracts";
import { isCancelledError } from "./errors";
import type { EventBus } from "./event-bus";
import type { Logger } from "./logger";
import type { Registry } from "./registry";
import type { ServiceContainer } from "./services";

export interface CommandBusOptions {
  registry: Registry;
  events: EventBus;
  services: ServiceContainer;
  l10n: L10n;
  logger: Logger;
  audit: AuditLog;
  capabilities: Capabilities;
}

export interface ExecuteOptions {
  windowId?: string;
}

/**
 * Single entry point for user-visible operations. Adds operation ids, audit
 * records, timing and `command:executed` events around feature commands.
 */
export class CommandBus {
  private readonly registry: Registry;
  private readonly events: EventBus;
  private readonly services: ServiceContainer;
  private readonly l10n: L10n;
  private readonly logger: Logger;
  private readonly audit: AuditLog;
  private readonly capabilities: Capabilities;
  private counter = 0;

  constructor(options: CommandBusOptions) {
    this.registry = options.registry;
    this.events = options.events;
    this.services = options.services;
    this.l10n = options.l10n;
    this.logger = options.logger;
    this.audit = options.audit;
    this.capabilities = options.capabilities;
  }

  private nextOpId(): string {
    this.counter += 1;
    return `op-${Date.now().toString(36)}-${this.counter.toString(36)}`;
  }

  buildContext(windowId?: string): CommandRunContext {
    return {
      l10n: this.l10n,
      services: this.services,
      events: this.events,
      logger: this.logger.child("command"),
      capabilities: this.capabilities,
      ...(windowId ? { windowId } : {}),
    };
  }

  async execute<T = unknown>(
    commandId: string,
    args: any = {},
    options: ExecuteOptions = {},
  ): Promise<CommandResult<T>> {
    const opId = this.nextOpId();
    const startedAt = Date.now();
    const command = this.registry.get("commands", commandId) as
      | (CommandContribution & { owner: string })
      | undefined;
    if (!command) {
      const error = `Unknown command: ${commandId}`;
      this.audit.append({
        opId,
        action: commandId,
        targetType: "command",
        targetId: commandId,
        summary: `unknown command`,
        ok: false,
      });
      this.logger.warn("command.unknown", error, { opId, commandId });
      await this.emitExecuted(commandId, opId, false, 0, error);
      return { ok: false, error, opId };
    }

    const runCtx = this.buildContext(options.windowId);
    try {
      if (command.when && !command.when(args, runCtx)) {
        const reason = "command-disabled";
        this.logger.debug("command.skipped", "Command disabled by when()", {
          opId,
          commandId,
          owner: command.owner,
        });
        return { ok: false, cancelled: true, reason, opId };
      }
    } catch (error) {
      this.logger.warn("command.when_failed", String(error), { opId, commandId });
      return { ok: false, error: String(error), opId };
    }

    this.logger.debug("command.start", "Executing command", {
      opId,
      commandId,
      owner: command.owner,
    });

    try {
      const value = await command.run(args, runCtx);
      const ms = Date.now() - startedAt;
      this.audit.append({
        opId,
        action: commandId,
        targetType: "command",
        targetId: commandId,
        summary: summarizeArgs(args),
        ok: true,
      });
      this.logger.info("command.executed", "Command executed", {
        opId,
        commandId,
        owner: command.owner,
        ok: true,
        ms,
      });
      await this.emitExecuted(commandId, opId, true, ms);
      return { ok: true, value: value as T, opId };
    } catch (error) {
      const ms = Date.now() - startedAt;
      const cancelled = isCancelledError(error);
      const reason = cancelled ? error.reason : undefined;
      const message = cancelled ? reason : error instanceof Error ? error.message : String(error);
      this.audit.append({
        opId,
        action: commandId,
        targetType: "command",
        targetId: commandId,
        summary: cancelled ? `blocked: ${reason}` : `failed: ${message}`,
        ok: false,
      });
      if (cancelled) {
        this.logger.info("command.cancelled", "Command blocked", {
          opId,
          commandId,
          reason,
          ms,
        });
      } else {
        this.logger.error("command.failed", "Command failed", {
          opId,
          commandId,
          error: message,
          ms,
        });
      }
      await this.emitExecuted(commandId, opId, false, ms, message);
      return {
        ok: false,
        ...(cancelled ? { cancelled: true, reason } : {}),
        error: message,
        opId,
      };
    }
  }

  private async emitExecuted(
    commandId: string,
    opId: string,
    ok: boolean,
    ms: number,
    error?: string,
  ): Promise<void> {
    try {
      await this.events.emit("command:executed", {
        commandId,
        opId,
        ok,
        ms,
        ...(error ? { error } : {}),
      });
    } catch {
      // Observer errors are already isolated by EventBus.
    }
  }
}

/** Only safe identifiers are recorded in audit summaries, never titles or paths. */
export function summarizeArgs(args: unknown): string {
  if (!args || typeof args !== "object") {
    return "";
  }
  const record = args as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ["groupId", "tabId", "windowId", "groupId", "dock", "mode", "enabled"]) {
    const value = record[key];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      parts.push(`${key}=${String(value).slice(0, 64)}`);
    }
  }
  return parts.join(" ");
}
