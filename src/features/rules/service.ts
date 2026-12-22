import type { TabKind, TabSnapshot, WindowId } from "../../core/domain/types";
import type { ItemFacts, ItemPort, TabPort } from "../../core/ports";
import type { FeatureStorage, L10n } from "../../kernel/contracts";
import { isCancelledError } from "../../kernel/errors";
import type { ScopedLogger } from "../../kernel/logger";
import type { GroupsService } from "../groups-core/types";
import type { ReadingQueueService, ReadingStatus } from "../reading-queue/service";

export type RuleField =
  | "collection"
  | "tag"
  | "itemType"
  | "author"
  | "year"
  | "publication"
  | "title"
  | "tabKind"
  | "hasAnnotations"
  | "readingStatus";

export const RULE_FIELDS: readonly RuleField[] = [
  "collection",
  "tag",
  "itemType",
  "author",
  "year",
  "publication",
  "title",
  "tabKind",
  "hasAnnotations",
  "readingStatus",
];

export type RuleOperator =
  | "is"
  | "isNot"
  | "contains"
  | "notContains"
  | "matches"
  | "gt"
  | "lt"
  | "in"
  | "notIn"
  | "exists"
  | "notExists";

export const RULE_OPERATORS: readonly RuleOperator[] = [
  "is",
  "isNot",
  "contains",
  "notContains",
  "matches",
  "gt",
  "lt",
  "in",
  "notIn",
  "exists",
  "notExists",
];

export type RuleCombinator = "all" | "any";
export type RuleActionType = "assign" | "suggest";

export interface RuleConditionGroup {
  combinator: RuleCombinator;
  conditions: RuleCondition[];
}

export interface RuleCondition {
  field: RuleField;
  operator: RuleOperator;
  value?: string;
  not?: boolean;
  /** Nested group (JSON / API); overrides field/operator when present. */
  group?: RuleConditionGroup;
}

export interface RuleAction {
  type: RuleActionType;
  groupId: string;
}

export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  combinator: RuleCombinator;
  conditions: RuleCondition[];
  action: RuleAction;
  createdAt: number;
  updatedAt: number;
}

export interface RulesData {
  items: Rule[];
}

export const DEFAULT_RULES_DATA: RulesData = { items: [] };

export interface RuleInput {
  name?: string;
  enabled?: boolean;
  combinator?: RuleCombinator;
  conditions: RuleCondition[];
  action: RuleAction;
}

export interface RuleExportFile {
  kind: "grouptab-rules";
  formatVersion: 1;
  exportedAt: string;
  rules: Rule[];
}

export interface RuleTabContext {
  windowId: string;
  tabId: string;
  kind: TabKind;
  itemID?: number;
  title: string;
  facts?: ItemFacts;
  readingStatus?: ReadingStatus;
}

export interface RuleMatchOptions {
  actions?: RuleActionType[];
}

export interface RulesServiceOptions {
  storage: FeatureStorage<RulesData>;
  groups: GroupsService;
  itemPort: ItemPort;
  tabPort: TabPort;
  reading?: () => ReadingQueueService | undefined;
  logger: ScopedLogger;
  l10n: L10n;
  now?: () => number;
  newId?: (prefix: string) => string;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function defaultNewId(prefix: string): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}-${crypto.randomUUID()}`;
    }
  } catch {
    // Fall through.
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function isRuleField(value: unknown): value is RuleField {
  return typeof value === "string" && (RULE_FIELDS as readonly string[]).includes(value);
}

export function isRuleOperator(value: unknown): value is RuleOperator {
  return typeof value === "string" && (RULE_OPERATORS as readonly string[]).includes(value);
}

export function isRuleCombinator(value: unknown): value is RuleCombinator {
  return value === "all" || value === "any";
}

export function isRuleActionType(value: unknown): value is RuleActionType {
  return value === "assign" || value === "suggest";
}

function normalizeValue(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  return undefined;
}

export function normalizeConditions(raw: unknown): RuleCondition[] | null {
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }
  const result: RuleCondition[] = [];
  for (const item of raw) {
    const condition = normalizeCondition(item);
    if (!condition) {
      return null;
    }
    result.push(condition);
  }
  return result;
}

export function normalizeCondition(raw: unknown): RuleCondition | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const input = raw as Record<string, unknown>;
  if (input.group && typeof input.group === "object") {
    const group = input.group as Record<string, unknown>;
    const conditions = normalizeConditions(group.conditions);
    if (!conditions) {
      return null;
    }
    const condition: RuleCondition = {
      field: "title",
      operator: "contains",
      group: {
        combinator: isRuleCombinator(group.combinator) ? group.combinator : "all",
        conditions,
      },
    };
    if (input.not === true) {
      condition.not = true;
    }
    return condition;
  }
  if (!isRuleField(input.field) || !isRuleOperator(input.operator)) {
    return null;
  }
  const condition: RuleCondition = { field: input.field, operator: input.operator };
  const value = normalizeValue(input.value);
  if (value !== undefined) {
    condition.value = value;
  }
  if (input.not === true) {
    condition.not = true;
  }
  return condition;
}

export function normalizeAction(raw: unknown): RuleAction | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const input = raw as Record<string, unknown>;
  if (!isRuleActionType(input.type)) {
    return null;
  }
  const groupId = typeof input.groupId === "string" ? input.groupId.trim() : "";
  if (!groupId) {
    return null;
  }
  return { type: input.type, groupId };
}

function fieldValues(condition: RuleCondition, ctx: RuleTabContext): string[] {
  const facts = ctx.facts;
  switch (condition.field) {
    case "collection": {
      const values: string[] = [];
      if (facts) {
        values.push(...facts.collectionNames, ...facts.collectionIDs.map((id) => String(id)));
      }
      return values.filter(Boolean);
    }
    case "tag":
      return (facts?.tags ?? []).filter(Boolean);
    case "itemType":
      return facts?.itemType ? [facts.itemType] : [];
    case "author":
      return (facts?.authors ?? []).filter(Boolean);
    case "year":
      return facts?.year !== undefined ? [String(facts.year)] : [];
    case "publication":
      return facts?.publication ? [facts.publication] : [];
    case "title":
      return [ctx.title || facts?.title || ""].filter(Boolean);
    case "tabKind":
      return [ctx.kind];
    case "hasAnnotations":
      return facts ? [facts.hasAnnotations ? "true" : "false"] : [];
    case "readingStatus":
      return [ctx.readingStatus ?? "to-read"];
  }
}

function matchList(candidates: string[], target: string): boolean {
  return candidates.some((value) => value === target);
}

export function evaluateCondition(condition: RuleCondition, ctx: RuleTabContext): boolean {
  let result: boolean;
  if (condition.group) {
    const group = condition.group;
    if (!group.conditions.length) {
      result = false;
    } else if (group.combinator === "all") {
      result = group.conditions.every((child) => evaluateCondition(child, ctx));
    } else {
      result = group.conditions.some((child) => evaluateCondition(child, ctx));
    }
    return condition.not === true ? !result : result;
  }
  const values = fieldValues(condition, ctx);
  const candidates = values.map((value) => value.toLowerCase());
  const rawTarget = String(condition.value ?? "").trim();
  const target = rawTarget.toLowerCase();
  switch (condition.operator) {
    case "exists":
      result = values.length > 0;
      break;
    case "notExists":
      result = values.length === 0;
      break;
    case "is":
      result = Boolean(target) && matchList(candidates, target);
      break;
    case "isNot":
      result = !target || !matchList(candidates, target);
      break;
    case "contains":
      result = Boolean(target) && candidates.some((value) => value.includes(target));
      break;
    case "notContains":
      result = !target || !candidates.some((value) => value.includes(target));
      break;
    case "matches": {
      try {
        const regex = new RegExp(rawTarget, "i");
        result = candidates.some((value) => regex.test(value));
      } catch {
        result = false;
      }
      break;
    }
    case "gt":
    case "lt": {
      const targetNumber = Number(rawTarget);
      if (!Number.isFinite(targetNumber)) {
        result = false;
        break;
      }
      result = values.some((value) => {
        const number = Number(value);
        if (!Number.isFinite(number)) {
          return false;
        }
        return condition.operator === "gt" ? number > targetNumber : number < targetNumber;
      });
      break;
    }
    case "in":
    case "notIn": {
      const set = new Set(
        rawTarget
          .split(",")
          .map((part) => part.trim().toLowerCase())
          .filter(Boolean),
      );
      const matched = set.size > 0 && candidates.some((value) => set.has(value));
      result = condition.operator === "in" ? matched : !matched;
      break;
    }
    default:
      result = false;
  }
  return condition.not === true ? !result : result;
}

export function evaluateRule(rule: Rule, ctx: RuleTabContext): boolean {
  if (!rule.conditions.length) {
    return false;
  }
  if (rule.combinator === "all") {
    return rule.conditions.every((condition) => evaluateCondition(condition, ctx));
  }
  return rule.conditions.some((condition) => evaluateCondition(condition, ctx));
}

/**
 * Rule engine: stores rules, evaluates condition groups against tab/item facts
 * and applies auto-assign rules to new ungrouped tabs. Exposes the `rules`
 * service for organize-wizard and future features.
 */
export class RulesService {
  private readonly storage: FeatureStorage<RulesData>;
  private readonly groups: GroupsService;
  private readonly itemPort: ItemPort;
  private readonly tabPort: TabPort;
  private readonly reading?: () => ReadingQueueService | undefined;
  private readonly logger: ScopedLogger;
  private readonly l10n: L10n;
  private readonly now: () => number;
  private readonly newId: (prefix: string) => string;

  constructor(options: RulesServiceOptions) {
    this.storage = options.storage;
    this.groups = options.groups;
    this.itemPort = options.itemPort;
    this.tabPort = options.tabPort;
    this.reading = options.reading;
    this.logger = options.logger;
    this.l10n = options.l10n;
    this.now = options.now ?? (() => Date.now());
    this.newId = options.newId ?? defaultNewId;
  }

  list(): Rule[] {
    return this.storage
      .get()
      .items.slice()
      .sort((a, b) => a.priority - b.priority || a.createdAt - b.createdAt);
  }

  get(id: string): Rule | undefined {
    return this.storage.get().items.find((item) => item.id === id);
  }

  async create(input: RuleInput): Promise<Rule> {
    const conditions = normalizeConditions(input.conditions);
    if (!conditions) {
      throw new Error("Rule requires at least one valid condition");
    }
    const action = normalizeAction(input.action);
    if (!action) {
      throw new Error("Rule action requires a type and target group");
    }
    const items = this.storage.get().items;
    const now = this.now();
    const maxPriority = items.reduce((max, item) => Math.max(max, item.priority), -1);
    const name =
      (input.name ?? "").trim() || this.l10n.t("grouptab-rules-default-name", { n: items.length + 1 });
    const rule: Rule = {
      id: this.newId("rule"),
      name,
      enabled: input.enabled !== false,
      priority: maxPriority + 1,
      combinator: isRuleCombinator(input.combinator) ? input.combinator : "all",
      conditions,
      action,
      createdAt: now,
      updatedAt: now,
    };
    await this.storage.update((draft) => {
      draft.items.push(rule);
    });
    this.logger.info("rules.created", "Rule created", {
      ruleId: rule.id,
      conditions: conditions.length,
      action: action.type,
      groupId: action.groupId,
    });
    return rule;
  }

  async update(id: string, patch: Partial<RuleInput>): Promise<Rule> {
    const existing = this.get(id);
    if (!existing) {
      throw new Error("Rule not found");
    }
    let updated: Rule | undefined;
    const nextConditions =
      patch.conditions !== undefined ? normalizeConditions(patch.conditions) : existing.conditions;
    if (!nextConditions) {
      throw new Error("Rule requires at least one valid condition");
    }
    const nextAction = patch.action !== undefined ? normalizeAction(patch.action) : existing.action;
    if (!nextAction) {
      throw new Error("Rule action requires a type and target group");
    }
    await this.storage.update((draft) => {
      const rule = draft.items.find((item) => item.id === id);
      if (!rule) {
        return;
      }
      if (patch.name !== undefined && patch.name.trim()) {
        rule.name = patch.name.trim();
      }
      if (patch.enabled !== undefined) {
        rule.enabled = Boolean(patch.enabled);
      }
      if (patch.combinator !== undefined && isRuleCombinator(patch.combinator)) {
        rule.combinator = patch.combinator;
      }
      rule.conditions = nextConditions;
      rule.action = nextAction;
      rule.updatedAt = this.now();
      updated = clone(rule);
    });
    if (!updated) {
      throw new Error("Rule not found");
    }
    this.logger.info("rules.updated", "Rule updated", {
      ruleId: id,
      enabled: updated.enabled,
      conditions: updated.conditions.length,
      action: updated.action.type,
    });
    return updated;
  }

  async setEnabled(id: string, enabled: boolean): Promise<Rule> {
    return this.update(id, { enabled });
  }

  async remove(id: string): Promise<boolean> {
    let removed = false;
    await this.storage.update((draft) => {
      const index = draft.items.findIndex((item) => item.id === id);
      if (index !== -1) {
        draft.items.splice(index, 1);
        removed = true;
      }
    });
    if (removed) {
      this.logger.info("rules.deleted", "Rule deleted", { ruleId: id });
    }
    return removed;
  }

  async move(id: string, delta: number): Promise<boolean> {
    const sorted = this.list();
    const index = sorted.findIndex((item) => item.id === id);
    const target = index + (delta < 0 ? -1 : 1);
    if (index < 0 || target < 0 || target >= sorted.length) {
      return false;
    }
    const a = sorted[index]!;
    const b = sorted[target]!;
    await this.storage.update((draft) => {
      const ra = draft.items.find((item) => item.id === a.id);
      const rb = draft.items.find((item) => item.id === b.id);
      if (ra && rb) {
        const tmp = ra.priority;
        ra.priority = rb.priority;
        rb.priority = tmp;
        ra.updatedAt = this.now();
        rb.updatedAt = this.now();
      }
    });
    this.logger.info("rules.moved", "Rule priority changed", { ruleId: id, delta });
    return true;
  }

  exportRules(): RuleExportFile {
    return {
      kind: "grouptab-rules",
      formatVersion: 1,
      exportedAt: new Date(this.now()).toISOString(),
      rules: this.list().map((rule) => clone(rule)),
    };
  }

  async importRules(json: string): Promise<Rule[]> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new Error("Invalid rules JSON");
    }
    const source = parsed as Record<string, unknown>;
    const rawRules = Array.isArray(source?.rules)
      ? (source.rules as unknown[])
      : Array.isArray(parsed)
        ? (parsed as unknown[])
        : [];
    const created: Rule[] = [];
    for (const raw of rawRules) {
      if (!raw || typeof raw !== "object") {
        continue;
      }
      const input = raw as Record<string, unknown>;
      const conditions = normalizeConditions(input.conditions);
      const action = normalizeAction(input.action);
      if (!conditions || !action) {
        continue;
      }
      const rule = await this.create({
        ...(typeof input.name === "string" ? { name: input.name } : {}),
        ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
        ...(isRuleCombinator(input.combinator) ? { combinator: input.combinator } : {}),
        conditions,
        action,
      });
      created.push(rule);
    }
    this.logger.info("rules.imported", "Rules imported", { count: created.length });
    return created;
  }

  async buildContext(windowId: WindowId, tab: TabSnapshot): Promise<RuleTabContext> {
    const facts =
      tab.itemID !== undefined ? await this.itemPort.getFacts(tab.itemID) : undefined;
    const readingStatus =
      tab.kind !== "library" && tab.itemID !== undefined
        ? (this.reading?.()?.statusOf(tab.itemID) ?? "to-read")
        : undefined;
    return {
      windowId,
      tabId: tab.tabId,
      kind: tab.kind,
      ...(tab.itemID !== undefined ? { itemID: tab.itemID } : {}),
      title: tab.title || facts?.title || "",
      ...(facts ? { facts } : {}),
      ...(readingStatus ? { readingStatus } : {}),
    };
  }

  async match(
    windowId: WindowId,
    tab: TabSnapshot,
    options: RuleMatchOptions = {},
  ): Promise<Rule | undefined> {
    const context = await this.buildContext(windowId, tab);
    for (const rule of this.list()) {
      if (!rule.enabled) {
        continue;
      }
      if (options.actions && !options.actions.includes(rule.action.type)) {
        continue;
      }
      if (!this.groups.getGroup(rule.action.groupId)) {
        continue;
      }
      if (evaluateRule(rule, context)) {
        return rule;
      }
    }
    return undefined;
  }

  /** Evaluates ungrouped live tabs and binds matches for auto-assign rules. */
  async applyAuto(windowId: WindowId): Promise<{ bound: number; skipped: number }> {
    const snapshot = this.groups.getWindowSnapshot(windowId);
    let bound = 0;
    let skipped = 0;
    for (const tab of snapshot.ungrouped) {
      if (tab.pinned) {
        continue;
      }
      const rule = await this.match(windowId, tab, { actions: ["assign"] });
      if (!rule) {
        continue;
      }
      try {
        await this.groups.bindTab(windowId, tab.tabId, rule.action.groupId);
        bound += 1;
        this.logger.info("rules.auto_assigned", "Tab auto-assigned by rule", {
          windowId,
          tabId: tab.tabId,
          ruleId: rule.id,
          groupId: rule.action.groupId,
        });
      } catch (error) {
        skipped += 1;
        if (!isCancelledError(error)) {
          this.logger.warn("rules.assign_failed", "Auto-assign failed", {
            windowId,
            tabId: tab.tabId,
            ruleId: rule.id,
            error: String(error),
          });
        }
      }
    }
    return { bound, skipped };
  }
}
