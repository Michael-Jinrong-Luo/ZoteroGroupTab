import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import type { GroupsService } from "../groups-core/types";
import type { RulesService } from "../rules/service";
import { OrganizeWizardService, type WizardPreview } from "./service";

let service: OrganizeWizardService | undefined;
let lastPreview: WizardPreview | undefined;

function requireService(): OrganizeWizardService {
  if (!service) {
    throw new Error("organize-wizard service is not ready");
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

const commands: CommandContribution[] = [
  {
    id: "wizard.preview",
    title: "grouptab-wizard-scan",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const preview = await requireService().preview(windowId);
      lastPreview = preview;
      ctx.services.tryGet<UiContext>("ui")?.refresh();
      return preview;
    },
  },
  {
    id: "wizard.apply",
    title: "grouptab-wizard-apply",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      if (!windowId) {
        throw new Error("windowId is required");
      }
      const tabIds = Array.isArray(args?.tabIds)
        ? args.tabIds.filter((id: unknown): id is string => typeof id === "string")
        : undefined;
      const result = await requireService().apply(windowId, {
        ...(tabIds ? { tabIds } : {}),
        all: args?.all === true,
      });
      const ui = ctx.services.tryGet<UiContext>("ui");
      if (result.applied > 0) {
        ui?.toast(ctx.l10n.t("grouptab-wizard-applied", { applied: result.applied }), "info");
      }
      if (result.skipped > 0) {
        ui?.toast(ctx.l10n.t("grouptab-wizard-skipped", { count: result.skipped }), "warn");
      }
      lastPreview = undefined;
      ui?.refresh();
      return result;
    },
  },
];

const slots: SlotContribution[] = [
  {
    id: "organize-wizard.slot.panel",
    slot: "hub.panels",
    title: "grouptab-wizard-title",
    icon: "wand",
    priority: 32,
    render(ctx) {
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const windowId = ctx.windowId as string;
      const preview = lastPreview && lastPreview.windowId === windowId ? lastPreview : undefined;

      const details = doc.createElement("details");
      details.className = "gt-details gt-wizard";
      const summary = doc.createElement("summary");
      summary.appendChild(el(doc, "span", "gt-summary-label", l10n.t("grouptab-wizard-title")));
      if (preview) {
        summary.appendChild(el(doc, "span", "gt-section-count", String(preview.suggestions.length)));
      }
      details.appendChild(summary);
      const body = el(doc, "div", "gt-details-body");
      body.appendChild(el(doc, "div", "gt-hotkeys-hint", l10n.t("grouptab-wizard-hint")));

      const toolbar = el(doc, "div", "gt-section-actions");
      toolbar.appendChild(
        button(doc, "gt-btn gt-wizard-scan", l10n.t("grouptab-wizard-scan"), () => {
          void ctx.execute("wizard.preview", {});
        }),
      );
      body.appendChild(toolbar);

      if (!preview) {
        body.appendChild(el(doc, "div", "gt-empty", l10n.t("grouptab-wizard-empty")));
        details.appendChild(body);
        return details;
      }
      if (!preview.suggestions.length) {
        body.appendChild(el(doc, "div", "gt-empty", l10n.t("grouptab-wizard-none")));
        if (preview.unmatched > 0) {
          body.appendChild(
            el(
              doc,
              "div",
              "gt-wizard-unmatched",
              l10n.t("grouptab-wizard-unmatched", { count: preview.unmatched }),
            ),
          );
        }
        details.appendChild(body);
        return details;
      }

      const list = el(doc, "div", "gt-wizard-list");
      for (const suggestion of preview.suggestions) {
        const row = el(doc, "div", "gt-wizard-row");
        row.setAttribute("data-tab-id", suggestion.tabId);
        const checkbox = doc.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "gt-wizard-check";
        checkbox.checked = true;
        row.appendChild(checkbox);
        const main = el(doc, "div", "gt-wizard-main");
        main.appendChild(el(doc, "div", "gt-wizard-title", suggestion.title));
        main.appendChild(
          el(
            doc,
            "div",
            "gt-wizard-meta",
            `${l10n.t("grouptab-wizard-rule", { name: suggestion.ruleName })} · ${
              suggestion.groupName
            }`,
          ),
        );
        row.appendChild(main);
        list.appendChild(row);
      }
      body.appendChild(list);
      if (preview.unmatched > 0) {
        body.appendChild(
          el(
            doc,
            "div",
            "gt-wizard-unmatched",
            l10n.t("grouptab-wizard-unmatched", { count: preview.unmatched }),
          ),
        );
      }

      const applyRow = el(doc, "div", "gt-section-actions");
      applyRow.appendChild(
        button(doc, "gt-btn gt-primary gt-wizard-apply", l10n.t("grouptab-wizard-apply"), () => {
          const tabIds = Array.from(details.querySelectorAll(".gt-wizard-row"))
            .filter(
              (row) => (row.querySelector(".gt-wizard-check") as HTMLInputElement | null)?.checked,
            )
            .map((row) => row.getAttribute("data-tab-id") ?? "")
            .filter(Boolean);
          void ctx.execute("wizard.apply", { tabIds });
        }),
      );
      applyRow.appendChild(
        button(doc, "gt-btn gt-wizard-apply-all", l10n.t("grouptab-wizard-apply-all"), () => {
          void ctx.execute("wizard.apply", { all: true });
        }),
      );
      body.appendChild(applyRow);
      details.appendChild(body);
      return details;
    },
  },
];

/**
 * Organize wizard: scans ungrouped tabs, previews rule-based suggestions and
 * applies the selected ones (dry-run first; explicit apply). Exposes the
 * `organizeWizard` service.
 */
export const organizeWizardFeature: FeatureModule = {
  id: "organize-wizard",
  name: "Organize Wizard",
  version: "0.1.0",
  requires: ["groups-core", "rules"],
  enabledByDefault: true,
  commands,
  slots,
  setup(ctx: FeatureContext) {
    const groups = ctx.services.get<GroupsService>("groups");
    const rules = ctx.services.get<RulesService>("rules");
    service = new OrganizeWizardService({ groups, rules, logger: ctx.logger });
    const svc = service;
    ctx.services.provide("organizeWizard", svc);
    ctx.disposables.addFn(() => {
      if (service === svc) {
        service = undefined;
      }
      lastPreview = undefined;
    });
    ctx.logger.info("feature.setup", "organize-wizard ready");
  },
};
