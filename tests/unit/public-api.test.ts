import { describe, expect, it, vi } from "vitest";
import { GroupTabPublicApiImpl, PUBLIC_API_VERSION } from "../../src/api/public-api";
import { EventBus } from "../../src/kernel/event-bus";
import { Registry } from "../../src/kernel/registry";
import { ServiceContainer } from "../../src/kernel/services";

function setup() {
  const registry = new Registry();
  const events = new EventBus();
  const services = new ServiceContainer();
  const execute = vi.fn(async (commandId: string, args: any, options: any) => ({
    ok: true,
    value: { commandId, args, windowId: options?.windowId },
  }));
  const providers = new Map<string, any>();
  const palette = {
    registerProvider: (provider: any) => {
      providers.set(provider.id, provider);
      return { dispose: () => providers.delete(provider.id) };
    },
    providers: () => [...providers.values()],
    search: async () => [],
  };
  services.provide("test", "palette", palette);
  const api = new GroupTabPublicApiImpl({
    registry,
    events,
    services,
    commandBus: { execute } as any,
  });
  return { api, registry, events, services, execute, providers };
}

describe("GroupTab public API", () => {
  it("registers and disposes one scoped extension without touching other contributions", async () => {
    const { api, registry, events, execute, providers } = setup();
    expect(api.apiVersion).toBe(PUBLIC_API_VERSION);
    const ext = api.createExtension({ id: "example-plugin", name: "Example", version: "1.0.0" });
    expect(api.extensions()).toEqual([
      { id: "example-plugin", name: "Example", version: "1.0.0", owner: "ext:example-plugin" },
    ]);

    const seen: any[] = [];
    ext.registerCommand({
      id: "example.hello",
      title: "Hello",
      palette: true,
      run: (args, ctx) => {
        seen.push({ args, windowId: ctx.windowId });
        return "ok";
      },
    });
    ext.registerMenu({
      id: "example.menu",
      surface: "group",
      label: "Hello",
      commandId: "example.hello",
    });
    ext.registerSlot({
      id: "example.slot",
      slot: "hub.panels",
      title: "Example",
      render: () => "content",
    });
    ext.registerPaletteProvider({
      id: "items",
      search: () => [{ id: "x", kind: "example", title: "X", run: () => undefined }],
    });
    let eventCount = 0;
    ext.on("example:ping", () => {
      eventCount += 1;
    });
    ext.before("example:before", (payload: any) => ({
      patch: { ...payload, touched: true },
    }));

    expect(registry.has("commands", "example.hello")).toBe(true);
    expect(registry.has("menus", "example.menu")).toBe(true);
    expect(registry.has("slots", "example.slot")).toBe(true);
    expect(providers.has("example-plugin:items")).toBe(true);

    const result = await ext.execute("example.hello", { value: 1 }, "w1");
    expect(result.ok).toBe(true);
    expect(execute).toHaveBeenCalledWith("example.hello", { value: 1 }, { windowId: "w1" });

    // Commands registered by extensions run with the simplified public context.
    const registered = registry.get("commands", "example.hello") as any;
    await registered.run({ value: 2 }, { windowId: "w2" });
    expect(seen).toEqual([{ args: { value: 2 }, windowId: "w2" }]);

    await events.emit("example:ping", {});
    expect(eventCount).toBe(1);
    const before = await events.emit("example:before", { touched: false });
    expect((before.payload as any).touched).toBe(true);

    ext.dispose();
    expect(ext.disposed).toBe(true);
    expect(registry.has("commands", "example.hello")).toBe(false);
    expect(registry.has("menus", "example.menu")).toBe(false);
    expect(registry.has("slots", "example.slot")).toBe(false);
    expect(providers.has("example-plugin:items")).toBe(false);
    expect(api.extensions()).toEqual([]);
    await events.emit("example:ping", {});
    expect(eventCount).toBe(1);
    expect(() => ext.registerCommand({ id: "x", title: "x", run: () => undefined })).toThrow();
  });

  it("validates extension ids and rejects duplicates", () => {
    const { api } = setup();
    expect(() => api.createExtension({ id: "" })).toThrow();
    expect(() => api.createExtension({ id: "bad id" })).toThrow();
    const first = api.createExtension({ id: "dup" });
    expect(() => api.createExtension({ id: "dup" })).toThrow();
    first.dispose();
    expect(() => api.createExtension({ id: "dup" })).not.toThrow();
  });
});
