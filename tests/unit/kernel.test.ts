import { describe, expect, it, vi } from "vitest";
import { AuditLog } from "../../src/kernel/audit";
import { CommandBus } from "../../src/kernel/command-bus";
import type { CommandContribution, FeatureModule } from "../../src/kernel/contracts";
import { CommandCancelledError } from "../../src/kernel/errors";
import { EventBus } from "../../src/kernel/event-bus";
import { FeatureManager } from "../../src/kernel/feature-manager";
import { L10nService } from "../../src/kernel/l10n";
import { Registry } from "../../src/kernel/registry";
import { ServiceContainer } from "../../src/kernel/services";
import { StateStore } from "../../src/kernel/state-store";
import { createTestLogger, MemoryPersistence, MemoryPrefs } from "../helpers/fakes";
import { normalizeState } from "../../src/core/domain/types";

function makeStateStore(persistence = new MemoryPersistence()) {
  const logger = createTestLogger();
  const store = new StateStore({
    persistence,
    logger: logger.child("state"),
    debounceMs: 0,
    retryDelaysMs: [],
  });
  return { store, persistence };
}

describe("EventBus", () => {
  it("runs before interceptors in priority order and allows patching", async () => {
    const bus = new EventBus();
    const order: string[] = [];
    bus.before<{ count: number; tag?: string }>(
      "demo",
      (payload) => {
        order.push("low");
        return { patch: { count: payload.count + 1 } };
      },
      { priority: 1 },
    );
    bus.before<{ count: number; tag?: string }>(
      "demo",
      (payload) => {
        order.push("high");
        return { patch: { count: payload.count * 10, tag: "seen" } };
      },
      { priority: 10 },
    );
    const result = await bus.emit("demo", { count: 2 });
    expect(order).toEqual(["high", "low"]);
    expect(result.cancelled).toBe(false);
    expect(result.payload).toEqual({ count: 21, tag: "seen" });
  });

  it("stops observers when an interceptor cancels", async () => {
    const bus = new EventBus();
    const observer = vi.fn();
    bus.before("guarded", () => ({ cancel: true, reason: "locked" }));
    bus.on("guarded", observer);
    const result = await bus.emit("guarded", { id: 1 });
    expect(result).toEqual({ cancelled: true, reason: "locked", payload: { id: 1 } });
    expect(observer).not.toHaveBeenCalled();
  });

  it("isolates observer errors and continues", async () => {
    const onError = vi.fn();
    const bus = new EventBus({ onError });
    const ok = vi.fn();
    bus.on("evt", () => {
      throw new Error("boom");
    });
    bus.on("evt", ok);
    await bus.emit("evt", {});
    expect(ok).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith("evt", expect.any(Error), "observer");
  });

  it("times out a hanging interceptor instead of blocking dispatch", async () => {
    const onError = vi.fn();
    const bus = new EventBus({ interceptorTimeoutMs: 10, onError });
    const observer = vi.fn();
    bus.before("slow", () => new Promise<void>(() => undefined));
    bus.on("slow", observer);
    const result = await bus.emit("slow", {});
    expect(result.cancelled).toBe(false);
    expect(observer).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith("slow", expect.any(Error), "interceptor");
  });
});

describe("Registry", () => {
  it("tracks owners and removes all contributions of a feature", () => {
    const registry = new Registry();
    const cmd: CommandContribution = {
      id: "demo.run",
      title: "Run",
      run: () => true,
    };
    registry.register("commands", "feat-a", cmd);
    registry.register("menus", "feat-a", {
      id: "feat-a.menu",
      surface: "group",
      label: "l",
      commandId: "demo.run",
    });
    registry.register("menus", "feat-b", {
      id: "feat-b.menu",
      surface: "group",
      label: "l",
      commandId: "demo.run",
      priority: 50,
    });
    expect(registry.counts()).toEqual({ commands: 1, menus: 2 });
    expect(registry.menus("group").map((menu) => menu.id)).toEqual([
      "feat-b.menu",
      "feat-a.menu",
    ]);
    expect(() => registry.register("commands", "feat-b", cmd)).toThrow(/already registered/);
    registry.unregisterOwner("feat-a");
    expect(registry.has("commands", "demo.run")).toBe(false);
    expect(registry.has("menus", "feat-a.menu")).toBe(false);
    expect(registry.has("menus", "feat-b.menu")).toBe(true);
  });
});

describe("StateStore", () => {
  it("debounces saves, persists mutations and reloads them", async () => {
    const persistence = new MemoryPersistence();
    const { store } = makeStateStore(persistence);
    await store.load();
    store.mutate((draft) => {
      draft.core.groups.g1 = {
        id: "g1",
        name: "One",
        color: "blue",
        order: 0,
        collapsed: false,
        locked: false,
        createdAt: 1,
        updatedAt: 1,
      };
    });
    await store.flush();
    expect(persistence.saves).toBe(1);
    expect(persistence.data?.core.groups.g1?.name).toBe("One");

    const reloaded = makeStateStore(persistence);
    await reloaded.store.load();
    expect(reloaded.store.peek().core.groups.g1?.name).toBe("One");
  });

  it("enters degraded mode when saving keeps failing and recovers later", async () => {
    const persistence = new MemoryPersistence();
    persistence.failNext = 1;
    const { store } = makeStateStore(persistence);
    await store.load();
    store.mutate((draft) => {
      draft.core.ui.panelWidth = 400;
    });
    await store.flush();
    expect(store.isDegraded()).toBe(true);
    await store.flush();
    expect(store.isDegraded()).toBe(false);
    expect(persistence.data?.core.ui.panelWidth).toBe(400);
  });

  it("migrates feature namespaces through envelopes", async () => {
    const { store } = makeStateStore();
    await store.load();
    store.mutate((draft) => {
      draft.ext.demo = { schemaVersion: 1, data: { value: 5 } };
    });
    const ns = store.namespace<{ value: number }>("demo", {
      schemaVersion: 2,
      defaultData: { value: 0 },
      migrations: [{ to: 2, migrate: (old: { value: number }) => ({ value: old.value + 1 }) }],
    });
    expect(ns.get().value).toBe(6);
    expect(store.peek().ext.demo?.schemaVersion).toBe(2);
  });

  it("keeps a valid dragged launcher position and rejects invalid values", () => {
    const valid = normalizeState({
      core: { ui: { launcherPosition: { left: 120.4, top: 88.6 } } },
    });
    expect(valid.core.ui.launcherPosition).toEqual({ left: 120, top: 89 });

    const invalid = normalizeState({
      core: { ui: { launcherPosition: { left: "x", top: 2 } } },
    });
    expect(invalid.core.ui.launcherPosition).toBeNull();

    const missing = normalizeState({ core: { ui: {} } });
    expect(missing.core.ui.launcherPosition).toBeNull();
  });
});

describe("CommandBus", () => {
  function setup() {
    const registry = new Registry();
    const events = new EventBus();
    const services = new ServiceContainer();
    const logger = createTestLogger();
    const audit = new AuditLog({
      logDir: "/data/group-tab/logs",
      baseDir: "/data/group-tab",
    });
    const capabilities = {
      tabDataPersist: true,
      hideTabs: true,
      moveTabs: true,
      menuManager: true,
      sessionUndoClose: true,
      ftl: true,
      multiWindow: true,
    };
    const bus = new CommandBus({
      registry,
      events,
      services,
      l10n: new L10nService("en-US"),
      logger,
      audit,
      capabilities,
    });
    return { registry, bus, audit, events };
  }

  it("records audit entries and emits command:executed", async () => {
    const { registry, bus, audit, events } = setup();
    const executed = vi.fn();
    events.on("command:executed", executed);
    registry.register("commands", "demo", {
      id: "demo.ok",
      title: "Ok",
      run: (args: { n: number }) => args.n * 2,
    });
    const result = await bus.execute<number>("demo.ok", { n: 21, windowId: "w1" });
    expect(result.ok).toBe(true);
    expect(result.value).toBe(42);
    expect(audit.recent(1)[0]).toMatchObject({ action: "demo.ok", ok: true });
    expect(executed).toHaveBeenCalledOnce();
  });

  it("returns cancelled results for CommandCancelledError", async () => {
    const { registry, bus, audit } = setup();
    registry.register("commands", "demo", {
      id: "demo.blocked",
      title: "Blocked",
      run: () => {
        throw new CommandCancelledError("group is locked");
      },
    });
    const result = await bus.execute("demo.blocked", {});
    expect(result).toMatchObject({
      ok: false,
      cancelled: true,
      reason: "group is locked",
    });
    expect(audit.recent(1)[0]).toMatchObject({ ok: false, summary: "blocked: group is locked" });
  });

  it("reports unknown commands without throwing", async () => {
    const { bus } = setup();
    const result = await bus.execute("missing.command", {});
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Unknown command/);
  });
});

describe("FeatureManager", () => {
  function makeModules() {
    const good: FeatureModule = {
      id: "core",
      name: "Core",
      version: "1.0.0",
      protected: true,
      commands: [{ id: "core.ping", title: "Ping", run: () => "pong" }],
      setup: () => undefined,
    };
    const dependent: FeatureModule = {
      id: "dependent",
      name: "Dependent",
      version: "1.0.0",
      requires: ["core"],
      commands: [{ id: "dependent.run", title: "Run", run: () => true }],
      setup: (ctx) => {
        ctx.services.provide("svc", { ok: true });
      },
    };
    const broken: FeatureModule = {
      id: "broken",
      name: "Broken",
      version: "1.0.0",
      commands: [{ id: "broken.cmd", title: "Broken", run: () => true }],
      setup: () => {
        throw new Error("setup exploded");
      },
    };
    const afterBroken: FeatureModule = {
      id: "after-broken",
      name: "After Broken",
      version: "1.0.0",
      requires: ["broken"],
      setup: () => undefined,
    };
    const optional: FeatureModule = {
      id: "optional",
      name: "Optional",
      version: "1.0.0",
      enabledByDefault: false,
      setup: () => undefined,
    };
    return [good, dependent, broken, afterBroken, optional];
  }

  it("loads in dependency order, rolls back failures and respects prefs", async () => {
    const registry = new Registry();
    const services = new ServiceContainer();
    const events = new EventBus();
    const prefs = new MemoryPrefs();
    const logger = createTestLogger();
    const store = new StateStore({
      persistence: new MemoryPersistence(),
      logger: logger.child("state"),
      debounceMs: 0,
      retryDelaysMs: [],
    });
    await store.load();
    const refresh = vi.fn();
    const manager = new FeatureManager({
      modules: makeModules(),
      registry,
      services,
      events,
      stateStore: store,
      prefs,
      l10n: new L10nService("en-US"),
      capabilities: {
        tabDataPersist: true,
        hideTabs: true,
        moveTabs: true,
        menuManager: true,
        sessionUndoClose: true,
        ftl: true,
        multiWindow: true,
      },
      logger,
      executeCommand: async () => ({ ok: true }),
      toast: () => undefined,
      refresh,
      setupTimeoutMs: 0,
    });
    await manager.loadEnabled();
    const byId = Object.fromEntries(manager.states().map((state) => [state.id, state]));
    expect(byId.core?.status).toBe("active");
    expect(byId.dependent?.status).toBe("active");
    expect(byId.broken?.status).toBe("failed");
    expect(byId.broken?.error).toContain("setup exploded");
    expect(byId["after-broken"]?.status).toBe("failed");
    expect(byId.optional?.status).toBe("disabled");
    // Failed feature contributions are rolled back.
    expect(registry.has("commands", "broken.cmd")).toBe(false);
    expect(services.has("svc")).toBe(true);

    // Protected features cannot be disabled.
    expect(await manager.disable("core")).toBe(false);
    expect(manager.isActive("core")).toBe(true);

    // Disabling a dependency cascades to its dependents and removes contributions.
    expect(await manager.disable("dependent")).toBe(true);
    expect(manager.isActive("dependent")).toBe(false);
    expect(registry.has("commands", "dependent.run")).toBe(false);
    expect(services.has("svc")).toBe(false);
    expect(prefs.get("extensions.grouptab.features.dependent.enabled")).toBe(false);

    // Re-enable at runtime.
    expect(await manager.enable("dependent")).toBe(true);
    expect(manager.isActive("dependent")).toBe(true);
    expect(registry.has("commands", "dependent.run")).toBe(true);
    expect(refresh).toHaveBeenCalled();
  });
});
