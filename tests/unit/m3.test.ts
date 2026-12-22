import { describe, expect, it, vi } from "vitest";
import { AuditLog } from "../../src/kernel/audit";
import { CommandBus } from "../../src/kernel/command-bus";
import type { UiContext } from "../../src/kernel/contracts";
import { EventBus } from "../../src/kernel/event-bus";
import { FeatureManager } from "../../src/kernel/feature-manager";
import { L10nService } from "../../src/kernel/l10n";
import { Registry } from "../../src/kernel/registry";
import { ServiceContainer } from "../../src/kernel/services";
import { StateStore } from "../../src/kernel/state-store";
import { PaletteRegistry } from "../../src/core/palette";
import { FEATURE_MODULES } from "../../src/features/index";
import { ZoteroNativeMenuAdapter } from "../../src/infrastructure/zotero/zotero-menu-adapter";
import type { GroupsService } from "../../src/features/groups-core/types";
import {
  evaluateCondition,
  evaluateRule,
  type Rule,
  type RuleTabContext,
} from "../../src/features/rules/service";
import type { WizardPreview } from "../../src/features/organize-wizard/service";
import type { Group } from "../../src/core/domain/types";
import {
  createTestLogger,
  FakeItemPort,
  FakeLibraryPort,
  FakeTabPort,
  MemoryPersistence,
  MemoryPrefs,
} from "../helpers/fakes";

async function createApp() {
  const prefs = new MemoryPrefs();
  const persistence = new MemoryPersistence();
  const logger = createTestLogger();
  const events = new EventBus();
  const registry = new Registry();
  const services = new ServiceContainer();
  const stateStore = new StateStore({
    persistence,
    logger: logger.child("state"),
    events,
    debounceMs: 0,
    retryDelaysMs: [],
  });
  const tabPort = new FakeTabPort();
  const itemPort = new FakeItemPort();
  itemPort.addItem({ itemID: 100, title: "Paper A", year: 2020 });
  itemPort.addItem({ itemID: 200, title: "Note B" });
  itemPort.addItem({ itemID: 101, title: "Paper C", year: 2021 });
  const libraryPort = new FakeLibraryPort();
  const palette = new PaletteRegistry();
  const l10n = new L10nService("en-US");
  const audit = new AuditLog({ logDir: "/data/group-tab/logs", baseDir: "/data/group-tab" });
  const toast = vi.fn();
  const refresh = vi.fn();
  const commandBus = new CommandBus({
    registry,
    events,
    services,
    l10n,
    logger,
    audit,
    capabilities: tabPort.capabilities,
  });
  const ui: UiContext = {
    toast,
    execute: (id, args) => commandBus.execute(id, args as any),
    refresh,
  };
  services.provide("test", "stateStore", stateStore);
  services.provide("test", "tabPort", tabPort);
  services.provide("test", "nativeMenu", new ZoteroNativeMenuAdapter());
  services.provide("test", "itemPort", itemPort);
  services.provide("test", "libraryPort", libraryPort);
  services.provide("test", "palette", palette);
  services.provide("test", "eventBus", events);
  services.provide("test", "registry", registry);
  services.provide("test", "services", services);
  services.provide("test", "logger", logger);
  services.provide("test", "audit", audit);
  services.provide("test", "l10n", l10n);
  services.provide("test", "ui", ui);
  services.provide("test", "capabilities", tabPort.capabilities as unknown as Record<string, unknown>);
  services.provide("test", "appInfo", {
    id: "grouptab@test",
    version: "0.1.0",
    zoteroVersion: "10.0.11",
    platformVersion: "140.0",
    locale: "en-US",
    baseDir: "/data/group-tab",
    logDir: "/data/group-tab/logs",
  });
  const manager = new FeatureManager({
    modules: FEATURE_MODULES,
    registry,
    services,
    events,
    stateStore,
    prefs,
    l10n,
    capabilities: tabPort.capabilities,
    logger,
    executeCommand: (id, args) => commandBus.execute(id, args as any),
    toast,
    refresh,
    setupTimeoutMs: 0,
  });
  services.provide("test", "features", manager);

  await stateStore.load();
  await manager.loadEnabled();

  tabPort.addWindow("w1");
  tabPort.addTab("w1", { id: "t1", type: "reader", title: "Paper A", itemID: 100 });
  tabPort.addTab("w1", { id: "t2", type: "note", title: "Note B", itemID: 200 });
  tabPort.addTab("w1", { id: "t3", type: "reader", title: "Paper C", itemID: 101 });
  await tabPort.select("w1", "t1");
  await events.emit("window:loaded", { windowId: "w1" });
  await new Promise((resolve) => setTimeout(resolve, 350));

  const exec = (id: string, args: Record<string, unknown> = {}) =>
    commandBus.execute(id, { windowId: "w1", ...args }, { windowId: "w1" });

  return {
    prefs,
    persistence,
    events,
    registry,
    services,
    stateStore,
    tabPort,
    itemPort,
    libraryPort,
    l10n,
    manager,
    commandBus,
    toast,
    refresh,
    exec,
    groups: () => services.get<GroupsService>("groups"),
    bindingOf: (tabId: string) =>
      services
        .get<GroupsService>("groups")
        .getWindowSnapshot("w1")
        .bindings.find((binding) => binding.tabId === tabId && !binding.orphaned),
  };
}

async function waitForCondition(probe: () => boolean, timeoutMs = 2500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (probe()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (!probe()) {
    throw new Error("condition not met in time");
  }
}

describe("rule evaluation", () => {
  const context: RuleTabContext = {
    windowId: "w1",
    tabId: "t1",
    kind: "reader",
    itemID: 100,
    title: "Deep Learning",
    readingStatus: "reading",
    facts: {
      itemID: 100,
      itemType: "journalArticle",
      title: "Deep Learning",
      authors: ["Smith, John", "Lee, Ann"],
      year: 2020,
      publication: "Nature",
      tags: ["AI", "ml"],
      collectionIDs: [5],
      collectionNames: ["Reading List"],
      hasAnnotations: true,
    },
  };

  const check = (
    field: string,
    operator: string,
    value?: string,
    extra: Record<string, unknown> = {},
  ): boolean =>
    evaluateCondition({ field, operator, value, ...extra } as any, context);

  it("evaluates every built-in field and operator", () => {
    expect(check("collection", "is", "Reading List")).toBe(true);
    expect(check("collection", "is", "5")).toBe(true);
    expect(check("collection", "contains", "reading")).toBe(true);
    expect(check("tag", "is", "ai")).toBe(true);
    expect(check("tag", "isNot", "other")).toBe(true);
    expect(check("tag", "contains", "m")).toBe(true);
    expect(check("tag", "notContains", "zzz")).toBe(true);
    expect(check("tag", "exists")).toBe(true);
    expect(check("tag", "notExists")).toBe(false);
    expect(check("itemType", "is", "journalArticle")).toBe(true);
    expect(check("author", "contains", "smith")).toBe(true);
    expect(check("year", "gt", "2019")).toBe(true);
    expect(check("year", "lt", "2019")).toBe(false);
    expect(check("publication", "contains", "nat")).toBe(true);
    expect(check("title", "matches", "^deep\\s+learning$")).toBe(true);
    expect(check("title", "matches", "[")).toBe(false);
    expect(check("tabKind", "is", "reader")).toBe(true);
    expect(check("tabKind", "in", "reader, note")).toBe(true);
    expect(check("hasAnnotations", "is", "true")).toBe(true);
    expect(check("readingStatus", "is", "reading")).toBe(true);
    expect(check("readingStatus", "isNot", "done")).toBe(true);
    expect(check("tag", "in", "ai, other")).toBe(true);
    expect(check("tag", "notIn", "ai, other")).toBe(false);
    // Per-condition negation and nested groups.
    expect(check("tag", "is", "ai", { not: true })).toBe(false);
    expect(
      check("title", "contains", "", {
        group: {
          combinator: "any",
          conditions: [
            { field: "tag", operator: "is", value: "nope" },
            { field: "year", operator: "gt", value: "2019" },
          ],
        },
      }),
    ).toBe(true);
    expect(
      check("title", "contains", "", {
        not: true,
        group: {
          combinator: "all",
          conditions: [
            { field: "tag", operator: "is", value: "ai" },
            { field: "year", operator: "gt", value: "2019" },
          ],
        },
      }),
    ).toBe(false);
  });

  it("combines conditions with all / any and never matches an empty rule", () => {
    const base = {
      id: "r1",
      name: "R",
      enabled: true,
      priority: 0,
      action: { type: "suggest", groupId: "g" },
      createdAt: 0,
      updatedAt: 0,
    } as const;
    const allRule: Rule = {
      ...base,
      combinator: "all",
      conditions: [
        { field: "tag", operator: "is", value: "ai" },
        { field: "year", operator: "gt", value: "2021" },
      ],
    };
    expect(evaluateRule(allRule, context)).toBe(false);
    expect(evaluateRule({ ...allRule, combinator: "any" }, context)).toBe(true);
    expect(evaluateRule({ ...allRule, conditions: [] }, context)).toBe(false);
  });
});

describe("rules feature", () => {
  it("auto-assigns new matching tabs, respects priority, lock and enable flags", async () => {
    const app = await createApp();
    expect(app.manager.states().find((state) => state.id === "rules")?.status).toBe("active");
    const groupA = (await app.exec("group.create", { name: "Rule A", bindActive: false }))
      .value as Group;
    const groupB = (await app.exec("group.create", { name: "Rule B", bindActive: false }))
      .value as Group;

    // Invalid rule is rejected with a notice.
    const invalid = await app.exec("rules.create", { conditions: [], action: { type: "assign", groupId: groupA.id } });
    expect(invalid.ok).toBe(false);
    expect(app.toast).toHaveBeenCalledWith("Rule is incomplete", "warn");

    const ruleA = (
      await app.exec("rules.create", {
        name: "Auto A",
        combinator: "all",
        conditions: [{ field: "title", operator: "contains", value: "Auto Note" }],
        action: { type: "assign", groupId: groupA.id },
      })
    ).value as Rule;
    expect(ruleA.enabled).toBe(true);
    expect(ruleA.priority).toBe(0);

    app.tabPort.addTab("w1", { id: "t4", type: "note", title: "Auto Note 1", itemID: 200 });
    app.tabPort.emitChanged("open");
    await waitForCondition(() => app.bindingOf("t4")?.groupId === groupA.id);
    expect(app.toast).not.toHaveBeenCalledWith("Auto-assigned", "info");

    // Non-matching tab stays ungrouped.
    app.tabPort.addTab("w1", { id: "t5", type: "note", title: "Other Tab", itemID: 200 });
    app.tabPort.emitChanged("open");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(app.bindingOf("t5")).toBeUndefined();

    // Locked target group blocks auto-assign (group-lock interceptor).
    await app.exec("group.lock", { groupId: groupA.id });
    app.tabPort.addTab("w1", { id: "t6", type: "note", title: "Auto Note 2", itemID: 200 });
    app.tabPort.emitChanged("open");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(app.bindingOf("t6")).toBeUndefined();
    expect(app.toast).toHaveBeenCalledWith("Group is locked", "warn");
    await app.exec("group.unlock", { groupId: groupA.id });

    // Priority: a later rule only wins once the higher-priority rule is removed/disabled.
    await app.exec("rules.create", {
      name: "Priority B",
      combinator: "all",
      conditions: [{ field: "title", operator: "contains", value: "Priority" }],
      action: { type: "assign", groupId: groupB.id },
    });
    app.tabPort.addTab("w1", { id: "t7", type: "note", title: "Priority 1", itemID: 200 });
    app.tabPort.emitChanged("open");
    await waitForCondition(() => app.bindingOf("t7")?.groupId === groupB.id);

    const rulePriorityA = (
      await app.exec("rules.create", {
        name: "Priority A",
        combinator: "all",
        conditions: [{ field: "title", operator: "contains", value: "Priority" }],
        action: { type: "assign", groupId: groupA.id },
      })
    ).value as Rule;
    // New rule has the lowest priority, so B still wins until A moves up.
    app.tabPort.addTab("w1", { id: "t8", type: "note", title: "Priority 2", itemID: 200 });
    app.tabPort.emitChanged("open");
    await waitForCondition(() => app.bindingOf("t8")?.groupId === groupB.id);
    expect((await app.exec("rules.move", { id: rulePriorityA.id, delta: -1 })).ok).toBe(true);
    app.tabPort.addTab("w1", { id: "t9", type: "note", title: "Priority 3", itemID: 200 });
    app.tabPort.emitChanged("open");
    await waitForCondition(() => app.bindingOf("t9")?.groupId === groupA.id);

    // Disabling a rule stops matching; suggest-only rules never auto-assign.
    await app.exec("rules.toggle", { id: rulePriorityA.id, enabled: false });
    app.tabPort.addTab("w1", { id: "t10", type: "note", title: "Priority 4", itemID: 200 });
    app.tabPort.emitChanged("open");
    await waitForCondition(() => app.bindingOf("t10")?.groupId === groupB.id);

    await app.exec("rules.create", {
      name: "Suggest Only",
      combinator: "any",
      conditions: [{ field: "title", operator: "contains", value: "Suggest Me" }],
      action: { type: "suggest", groupId: groupA.id },
    });
    app.tabPort.addTab("w1", { id: "t11", type: "note", title: "Suggest Me", itemID: 200 });
    app.tabPort.emitChanged("open");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(app.bindingOf("t11")).toBeUndefined();

    // Export / import round-trip and JSON validation.
    const exported = await app.exec("rules.export", {});
    const payload = exported.value as { kind: string; rules: Rule[] };
    expect(payload.kind).toBe("grouptab-rules");
    expect(payload.rules.length).toBeGreaterThanOrEqual(4);
    const imported = await app.exec("rules.import", { json: JSON.stringify(payload) });
    expect(imported.ok).toBe(true);
    expect((imported.value as Rule[]).length).toBe(payload.rules.length);
    const bad = await app.exec("rules.import", { json: "{" });
    expect(bad.ok).toBe(false);
    expect(app.toast).toHaveBeenCalledWith("Invalid rules JSON", "warn");

    // Deleting a rule removes it.
    const deleted = await app.exec("rules.delete", { id: ruleA.id });
    expect(deleted.ok && deleted.value === true).toBe(true);
  });
});

describe("organize-wizard feature", () => {
  it("previews rule suggestions without changing state and applies selected / all", async () => {
    const app = await createApp();
    const existing = (await app.exec("group.create", { name: "Existing", bindActive: false }))
      .value as Group;
    for (const tabId of ["t1", "t2", "t3"]) {
      await app.exec("group.bindTab", { tabId, groupId: existing.id });
    }
    const group = (await app.exec("group.create", { name: "Wizard Target", bindActive: false }))
      .value as Group;
    await app.exec("rules.create", {
      name: "Wizard Rule",
      combinator: "all",
      conditions: [{ field: "title", operator: "contains", value: "Wizard" }],
      action: { type: "suggest", groupId: group.id },
    });
    app.tabPort.addTab("w1", { id: "w1tab", type: "note", title: "Wizard Tab 1", itemID: 100 });
    app.tabPort.addTab("w1", { id: "w2tab", type: "note", title: "Wizard Tab 2", itemID: 200 });
    app.tabPort.addTab("w1", { id: "w3tab", type: "note", title: "Unmatched Tab", itemID: 101 });
    app.tabPort.emitChanged("open");

    const preview = (await app.exec("wizard.preview", {})).value as WizardPreview;
    expect(preview.suggestions.map((item) => item.tabId).sort()).toEqual(["w1tab", "w2tab"]);
    expect(preview.unmatched).toBe(1);
    expect(preview.suggestions[0]).toMatchObject({
      ruleName: "Wizard Rule",
      actionType: "suggest",
      groupId: group.id,
      groupName: "Wizard Target",
    });
    // Dry-run: nothing is bound yet (only the 3 pre-existing bindings remain).
    expect(app.groups().getWindowSnapshot("w1").bindings).toHaveLength(3);

    const partial = await app.exec("wizard.apply", { tabIds: ["w1tab"] });
    expect(partial.value).toEqual({ applied: 1, skipped: 0 });
    expect(app.bindingOf("w1tab")?.groupId).toBe(group.id);
    expect(app.bindingOf("w2tab")).toBeUndefined();
    expect(app.toast).toHaveBeenCalledWith("Applied 1 suggestions", "info");

    const remaining = (await app.exec("wizard.preview", {})).value as WizardPreview;
    expect(remaining.suggestions.map((item) => item.tabId)).toEqual(["w2tab"]);
    const all = await app.exec("wizard.apply", { all: true });
    expect(all.value).toEqual({ applied: 1, skipped: 0 });
    expect(app.bindingOf("w2tab")?.groupId).toBe(group.id);

    // Locked target group: suggestion is skipped with a notice.
    await app.exec("group.lock", { groupId: group.id });
    app.tabPort.addTab("w1", { id: "w4tab", type: "note", title: "Wizard Tab 4", itemID: 100 });
    app.tabPort.emitChanged("open");
    const lockedApply = await app.exec("wizard.apply", { all: true });
    expect(lockedApply.value).toEqual({ applied: 0, skipped: 1 });
    expect(app.toast).toHaveBeenCalledWith("1 suggestions were skipped", "warn");
    expect(app.bindingOf("w4tab")).toBeUndefined();
    await app.exec("group.unlock", { groupId: group.id });

    // Disabling rules cascades to the wizard (dependency).
    expect(await app.manager.disable("rules")).toBe(true);
    const states = Object.fromEntries(app.manager.states().map((state) => [state.id, state.status]));
    expect(states["organize-wizard"]).toBe("disabled");
    expect(app.services.has("rules")).toBe(false);
    expect(app.services.has("organizeWizard")).toBe(false);
  });
});
