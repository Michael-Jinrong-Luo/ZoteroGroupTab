import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import type { ItemPort, TabPort } from "../../core/ports";
import type { ScopedLogger } from "../../kernel/logger";
import type { GroupsService } from "../groups-core/types";
import type { ReadingQueueService } from "../reading-queue/service";
import {
  DEFAULT_RULES_DATA,
  RULE_FIELDS,
  RULE_OPERATORS,
  RulesService,
  isRuleCombinator,
  isRuleField,
  isRuleOperator,
  type Rule,
  type RuleCondition,
  type RuleField,
  type RulesData,
} from "./service";

let service: RulesService | undefined;
let l10nRef: FeatureContext["l10n"] | undefined;
let groupsRef: GroupsService | undefined;
let uiRef: UiContext | undefined;
let triggerAuto: (() => void) | undefined;

function requireService(): RulesService {
  if (!service) {
    throw new Error("rules service is not ready");
  }
  return service;
}

function el(doc: Document, tag: string, className: string, text?: string): HTMLElement {
  const node = doc.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function button(doc: Document, className: string, label: string, onClick: () => void): HTMLButtonElement {
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.textContent = label;
  btn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  return btn;
}

function toast(ctx: { services: { tryGet<T>(id: string): T | undefined } }, l10n: FeatureContext["l10n"], id: string, level: "info" | "warn" | "error"): void {
  ctx.services.tryGet<UiContext>("ui")?.toast(l10n.t(id), level);
}

const commands: CommandContribution[] = [
  {
    id: "rules.create",
    title: "grouptab-rules-new",
    async run(args, ctx) {
      const ui = ctx.services.tryGet<UiContext>("ui");
      try {
        const rule = await requireService().create({
          name: typeof args?.name === "string" ? args.name : undefined,
          enabled: args?.enabled !== false,
          combinator: isRuleCombinator(args?.combinator) ? args.combinator : "all",
          conditions: args?.conditions,
          action: args?.action,
        });
        ui?.toast(ctx.l10n.t("grouptab-rules-saved"), "info");
        ui?.refresh();
        triggerAuto?.();
        return rule;
      } catch (error) {
        ui?.toast(ctx.l10n.t("grouptab-rules-invalid"), "warn");
        throw error;
      }
    },
  },
  {
    id: "rules.update",
    title: "grouptab-rules-new",
    async run(args, ctx) {
      const ui = ctx.services.tryGet<UiContext>("ui");
      try {
        const patch: Record<string, unknown> = {};
        if (typeof args?.name === "string") patch.name = args.name;
        if (typeof args?.enabled === "boolean") patch.enabled = args.enabled;
        if (isRuleCombinator(args?.combinator)) patch.combinator = args.combinator;
        if (args?.conditions !== undefined) patch.conditions = args.conditions;
        if (args?.action !== undefined) patch.action = args.action;
        const rule = await requireService().update(String(args?.id ?? ""), patch);
        ui?.refresh();
        triggerAuto?.();
        return rule;
      } catch (error) {
        ui?.toast(ctx.l10n.t("grouptab-rules-invalid"), "warn");
        throw error;
      }
    },
  },
  {
    id: "rules.toggle",
    title: "grouptab-rules-title",
    async run(args, ctx) {
      const svc = requireService();
      const id = String(args?.id ?? "");
      const existing = svc.get(id);
      if (!existing) {
        throw new Error("Rule not found");
      }
      const enabled = args?.enabled === undefined ? !existing.enabled : Boolean(args.enabled);
      const rule = await svc.setEnabled(id, enabled);
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      triggerAuto?.();
      return rule;
    },
  },
  {
    id: "rules.delete",
    title: "grouptab-rules-delete",
    async run(args, ctx) {
      const ok = await requireService().remove(String(args?.id ?? ""));
      if (ok) {
        ctx.services
          .tryGet<UiContext>("ui")
          ?.toast(ctx.l10n.t("grouptab-rules-deleted"), "info");
        ctx.services.tryGet<UiContext>("ui")?.refresh();
      }
      return ok;
    },
  },
  {
    id: "rules.move",
    title: "grouptab-rules-priority-up",
    async run(args, ctx) {
      const ok = await requireService().move(
        String(args?.id ?? ""),
        Number(args?.delta) < 0 ? -1 : 1,
      );
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return ok;
    },
  },
  {
    id: "rules.export",
    title: "grouptab-rules-title",
    async run() {
      return requireService().exportRules();
    },
  },
  {
    id: "rules.import",
    title: "grouptab-rules-title",
    async run(args, ctx) {
      const ui = ctx.services.tryGet<UiContext>("ui");
      try {
        const rules = await requireService().importRules(String(args?.json ?? ""));
        ui?.toast(ctx.l10n.t("grouptab-rules-imported", { count: rules.length }), "info");
        ui?.refresh();
        triggerAuto?.();
        return rules;
      } catch (error) {
        ui?.toast(ctx.l10n.t("grouptab-rules-json-invalid"), "warn");
        throw error;
      }
    },
  },
];

function createValueControl(
  doc: Document,
  l10n: FeatureContext["l10n"],
  field: RuleField,
  initial = "",
): HTMLElement {
  if (field === "hasAnnotations") {
    const select = doc.createElement("select");
    select.className = "gt-select gt-rule-value";
    for (const value of ["true", "false"]) {
      const option = doc.createElement("option");
      option.value = value;
      option.textContent = l10n.t(`grouptab-rules-value-bool-${value}`);
      option.selected = (initial || "true") === value;
      select.appendChild(option);
    }
    return select;
  }
  if (field === "readingStatus") {
    const select = doc.createElement("select");
    select.className = "gt-select gt-rule-value";
    for (const value of ["to-read", "reading", "done"]) {
      const option = doc.createElement("option");
      option.value = value;
      option.textContent = l10n.t(`grouptab-reading-${value}`);
      option.selected = (initial || "to-read") === value;
      select.appendChild(option);
    }
    return select;
  }
  if (field === "tabKind") {
    const select = doc.createElement("select");
    select.className = "gt-select gt-rule-value";
    for (const value of ["reader", "note", "library"]) {
      const option = doc.createElement("option");
      option.value = value;
      option.textContent = l10n.t(`grouptab-rules-tabkind-${value}`);
      option.selected = (initial || "reader") === value;
      select.appendChild(option);
    }
    return select;
  }
  const input = doc.createElement("input");
  input.type = "text";
  input.className = "gt-input gt-rule-value";
  input.value = initial;
  input.placeholder = l10n.t("grouptab-rules-value");
  return input;
}

function createConditionRow(
  doc: Document,
  l10n: FeatureContext["l10n"],
  initial?: RuleCondition,
): HTMLElement {
  const row = el(doc, "div", "gt-rule-condition-row");
  const fieldSelect = doc.createElement("select");
  fieldSelect.className = "gt-select gt-rule-field";
  for (const field of RULE_FIELDS) {
    const option = doc.createElement("option");
    option.value = field;
    option.textContent = l10n.t(`grouptab-rules-field-${field}`);
    option.selected = (initial?.field ?? "title") === field;
    fieldSelect.appendChild(option);
  }
  const operatorSelect = doc.createElement("select");
  operatorSelect.className = "gt-select gt-rule-operator";
  for (const operator of RULE_OPERATORS) {
    const option = doc.createElement("option");
    option.value = operator;
    option.textContent = l10n.t(`grouptab-rules-op-${operator}`);
    option.selected = (initial?.operator ?? "contains") === operator;
    operatorSelect.appendChild(option);
  }
  const valueHolder = el(doc, "span", "gt-rule-value-holder");
  const setValue = (field: RuleField, value?: string): void => {
    while (valueHolder.firstChild) {
      valueHolder.removeChild(valueHolder.firstChild);
    }
    valueHolder.appendChild(createValueControl(doc, l10n, field, value ?? ""));
  };
  setValue((initial?.field ?? "title") as RuleField, initial?.value);
  fieldSelect.addEventListener("change", () => {
    setValue(fieldSelect.value as RuleField, "");
  });
  const remove = button(
    doc,
    "gt-icon-btn gt-rule-remove-condition",
    "×",
    () => {
      row.remove();
    },
  );
  remove.title = l10n.t("grouptab-rules-remove-condition");
  row.appendChild(fieldSelect);
  row.appendChild(operatorSelect);
  row.appendChild(valueHolder);
  row.appendChild(remove);
  return row;
}

function collectConditions(container: HTMLElement): RuleCondition[] {
  const conditions: RuleCondition[] = [];
  for (const row of Array.from(container.querySelectorAll(".gt-rule-condition-row"))) {
    const field = (row.querySelector(".gt-rule-field") as HTMLSelectElement | null)?.value;
    const operator = (row.querySelector(".gt-rule-operator") as HTMLSelectElement | null)?.value;
    const valueEl = row.querySelector(".gt-rule-value") as
      | HTMLInputElement
      | HTMLSelectElement
      | null;
    if (!isRuleField(field) || !isRuleOperator(operator)) {
      continue;
    }
    conditions.push({ field, operator, value: valueEl?.value ?? "" });
  }
  return conditions;
}

function conditionText(condition: RuleCondition, l10n: FeatureContext["l10n"]): string {
  let text: string;
  if (condition.group) {
    const inner = condition.group.conditions
      .map((child) => conditionText(child, l10n))
      .join(condition.group.combinator === "all" ? " AND " : " OR ");
    text = `(${inner})`;
  } else {
    const field = l10n.t(`grouptab-rules-field-${condition.field}`);
    const operator = l10n.t(`grouptab-rules-op-${condition.operator}`);
    const value = condition.value ? ` "${condition.value}"` : "";
    text = `${field} ${operator}${value}`;
  }
  return condition.not ? `${l10n.t("grouptab-rules-not")} ${text}` : text;
}

function ruleSummary(rule: Rule, l10n: FeatureContext["l10n"]): string {
  const conditions = rule.conditions
    .map((condition) => conditionText(condition, l10n))
    .join(rule.combinator === "all" ? " AND " : " OR ");
  const groupName = groupsRef?.getGroup(rule.action.groupId)?.name ?? rule.action.groupId;
  const action = `${l10n.t(`grouptab-rules-action-${rule.action.type}`)} → ${groupName}`;
  return l10n.t("grouptab-rules-summary", { conditions, action });
}

function renderRuleRow(
  doc: Document,
  l10n: FeatureContext["l10n"],
  ctx: any,
  rule: Rule,
): HTMLElement {
  const row = el(doc, "div", "gt-rule-row");
  row.setAttribute("data-rule-id", rule.id);
  const checkbox = doc.createElement("input");
  checkbox.type = "checkbox";
  checkbox.className = "gt-rule-enabled";
  checkbox.checked = rule.enabled;
  checkbox.title = l10n.t("grouptab-rules-title");
  checkbox.addEventListener("change", () => {
    void ctx.execute("rules.toggle", { id: rule.id, enabled: checkbox.checked });
  });
  row.appendChild(checkbox);

  const main = el(doc, "div", "gt-rule-main");
  main.appendChild(el(doc, "div", "gt-rule-row-name", rule.name));
  main.appendChild(el(doc, "div", "gt-rule-row-summary", ruleSummary(rule, l10n)));
  row.appendChild(main);

  const actions = el(doc, "div", "gt-rule-actions");
  actions.appendChild(
    button(doc, "gt-btn gt-rule-up", "↑", () => {
      void ctx.execute("rules.move", { id: rule.id, delta: -1 });
    }),
  );
  actions.appendChild(
    button(doc, "gt-btn gt-rule-down", "↓", () => {
      void ctx.execute("rules.move", { id: rule.id, delta: 1 });
    }),
  );
  actions.appendChild(
    button(doc, "gt-btn gt-danger gt-rule-delete", l10n.t("grouptab-rules-delete"), () => {
      void ctx.execute("rules.delete", { id: rule.id });
    }),
  );
  row.appendChild(actions);
  return row;
}

const slots: SlotContribution[] = [
  {
    id: "rules.slot.panel",
    slot: "hub.panels",
    title: "grouptab-rules-title",
    icon: "sliders",
    priority: 33,
    render(ctx) {
      const svc = requireService();
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const rules = svc.list();
      const groups = (ctx.snapshot?.groups ?? []) as Array<{ group: { id: string; name: string } }>;

      const details = doc.createElement("details");
      details.className = "gt-details gt-rules";
      const summary = doc.createElement("summary");
      summary.appendChild(el(doc, "span", "gt-summary-label", l10n.t("grouptab-rules-title")));
      summary.appendChild(el(doc, "span", "gt-section-count", String(rules.length)));
      details.appendChild(summary);
      const body = el(doc, "div", "gt-details-body");

      // New rule form.
      const form = el(doc, "div", "gt-rule-form");
      const nameInput = doc.createElement("input");
      nameInput.type = "text";
      nameInput.className = "gt-input gt-rule-name";
      nameInput.placeholder = l10n.t("grouptab-rules-name");
      form.appendChild(nameInput);

      const combinatorRow = el(doc, "div", "gt-field-row");
      const combinatorLabel = doc.createElement("label");
      combinatorLabel.textContent = l10n.t("grouptab-rules-combinator");
      const combinator = doc.createElement("select");
      combinator.className = "gt-select gt-rule-combinator";
      for (const value of ["all", "any"]) {
        const option = doc.createElement("option");
        option.value = value;
        option.textContent = l10n.t(`grouptab-rules-${value}`);
        combinator.appendChild(option);
      }
      combinatorRow.appendChild(combinatorLabel);
      combinatorRow.appendChild(combinator);
      form.appendChild(combinatorRow);

      const conditions = el(doc, "div", "gt-rule-conditions");
      conditions.appendChild(createConditionRow(doc, l10n));
      form.appendChild(conditions);
      form.appendChild(
        button(doc, "gt-btn gt-rule-add-condition", l10n.t("grouptab-rules-add-condition"), () => {
          conditions.appendChild(createConditionRow(doc, l10n));
        }),
      );

      const actionRow = el(doc, "div", "gt-field-row");
      const actionLabel = doc.createElement("label");
      actionLabel.textContent = l10n.t("grouptab-rules-action");
      const actionSelect = doc.createElement("select");
      actionSelect.className = "gt-select gt-rule-action";
      for (const value of ["assign", "suggest"]) {
        const option = doc.createElement("option");
        option.value = value;
        option.textContent = l10n.t(`grouptab-rules-action-${value}`);
        actionSelect.appendChild(option);
      }
      actionRow.appendChild(actionLabel);
      actionRow.appendChild(actionSelect);
      form.appendChild(actionRow);

      const targetRow = el(doc, "div", "gt-field-row");
      const targetLabel = doc.createElement("label");
      targetLabel.textContent = l10n.t("grouptab-rules-target");
      const groupSelect = doc.createElement("select");
      groupSelect.className = "gt-select gt-rule-group";
      for (const view of groups) {
        const option = doc.createElement("option");
        option.value = view.group.id;
        option.textContent = view.group.name;
        groupSelect.appendChild(option);
      }
      targetRow.appendChild(targetLabel);
      targetRow.appendChild(groupSelect);
      form.appendChild(targetRow);

      if (!groups.length) {
        form.appendChild(el(doc, "div", "gt-empty", l10n.t("grouptab-rules-no-groups")));
      } else {
        form.appendChild(
          button(doc, "gt-btn gt-primary gt-rule-save", l10n.t("grouptab-rules-save"), () => {
            const collected = collectConditions(conditions);
            if (!collected.length || !groupSelect.value) {
              uiRef?.toast(l10n.t("grouptab-rules-invalid"), "warn");
              return;
            }
            void ctx.execute("rules.create", {
              name: nameInput.value.trim() || undefined,
              combinator: combinator.value,
              conditions: collected,
              action: { type: actionSelect.value, groupId: groupSelect.value },
            });
          }),
        );
      }
      body.appendChild(form);

      const list = el(doc, "div", "gt-rules-list");
      if (!rules.length) {
        list.appendChild(el(doc, "div", "gt-empty", l10n.t("grouptab-rules-empty")));
      }
      for (const rule of rules) {
        list.appendChild(renderRuleRow(doc, l10n, ctx, rule));
      }
      body.appendChild(list);
      details.appendChild(body);
      return details;
    },
  },
];

/**
 * Rule engine: condition groups (all / any, nested groups and `not` via API or
 * JSON), priority, enable/disable, auto-assign on new ungrouped tabs and
 * suggest-only mode. Exposes the `rules` service for organize-wizard.
 */
export const rulesFeature: FeatureModule = {
  id: "rules",
  name: "Rules",
  version: "0.1.0",
  requires: ["groups-core"],
  enabledByDefault: true,
  commands,
  slots,
  setup(ctx: FeatureContext) {
    const groups = ctx.services.get<GroupsService>("groups");
    const tabPort = ctx.services.get<TabPort>("tabPort");
    const itemPort = ctx.services.get<ItemPort>("itemPort");
    const storage = ctx.storage.namespace<RulesData>("rules", {
      schemaVersion: 1,
      defaultData: DEFAULT_RULES_DATA,
    });
    l10nRef = ctx.l10n;
    groupsRef = groups;
    uiRef = ctx.services.tryGet<UiContext>("ui") ?? ctx.ui;
    void l10nRef;
    service = new RulesService({
      storage,
      groups,
      itemPort,
      tabPort,
      reading: () => ctx.services.tryGet<ReadingQueueService>("readingQueue"),
      logger: ctx.logger,
      l10n: ctx.l10n,
    });
    const svc = service;
    ctx.services.provide("rules", svc);
    ctx.disposables.addFn(() => {
      if (service === svc) {
        service = undefined;
      }
    });

    // Auto-assign rules are evaluated on new / changed tabs (debounced).
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    const evaluate = async (): Promise<void> => {
      if (running || !service) {
        return;
      }
      running = true;
      try {
        for (const ref of tabPort.listWindows()) {
          await service.applyAuto(ref.windowId);
        }
      } catch (error) {
        ctx.logger.warn("rules.auto_failed", "Auto-assign evaluation failed", {
          error: String(error),
        });
      } finally {
        running = false;
      }
    };
    const schedule = (): void => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = undefined;
        void evaluate();
      }, 300);
    };
    const sub = tabPort.onTabsChanged(() => schedule());
    triggerAuto = schedule;
    ctx.disposables.addFn(() => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      sub.dispose();
      if (triggerAuto === schedule) {
        triggerAuto = undefined;
      }
    });

    ctx.logger.info("feature.setup", "rules ready", { rules: svc.list().length });
  },
};
