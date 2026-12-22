export class CommandCancelledError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`Command cancelled: ${reason}`);
    this.name = "CommandCancelledError";
    this.reason = reason;
  }
}

export function isCancelledError(error: unknown): error is CommandCancelledError {
  return error instanceof CommandCancelledError || (error as { name?: string })?.name === "CommandCancelledError";
}
