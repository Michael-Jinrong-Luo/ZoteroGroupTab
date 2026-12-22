import type { TabKind, WindowId } from "../../core/domain/types";
import { isCancelledError } from "../../kernel/errors";
import type { ScopedLogger } from "../../kernel/logger";
import type { GroupsService } from "../groups-core/types";
import type { RuleActionType, RulesService } from "../rules/service";

export interface WizardSuggestion {
  tabId: string;
  title: string;
  kind: TabKind;
  ruleId: string;
  ruleName: string;
  actionType: RuleActionType;
  groupId: string;
  groupName: string;
}

export interface WizardPreview {
  windowId: WindowId;
  suggestions: WizardSuggestion[];
  unmatched: number;
}

export interface WizardApplyResult {
  applied: number;
  skipped: number;
}

export interface OrganizeWizardServiceOptions {
  groups: GroupsService;
  rules: RulesService;
  logger: ScopedLogger;
}

/**
 * Organize wizard: dry-run preview of rule suggestions for ungrouped tabs in a
 * window and explicit application of selected (or all) suggestions. Never
 * changes state during preview.
 */
export class OrganizeWizardService {
  private readonly groups: GroupsService;
  private readonly rules: RulesService;
  private readonly logger: ScopedLogger;

  constructor(options: OrganizeWizardServiceOptions) {
    this.groups = options.groups;
    this.rules = options.rules;
    this.logger = options.logger;
  }

  async preview(windowId: WindowId): Promise<WizardPreview> {
    const result = await this.compute(windowId);
    this.logger.info("wizard.previewed", "Organize wizard preview", {
      windowId,
      suggestions: result.suggestions.length,
      unmatched: result.unmatched,
    });
    return result;
  }

  async apply(
    windowId: WindowId,
    options: { tabIds?: string[]; all?: boolean } = {},
  ): Promise<WizardApplyResult> {
    const preview = await this.compute(windowId);
    const filter = options.all ? undefined : new Set(options.tabIds ?? []);
    let applied = 0;
    let skipped = 0;
    for (const suggestion of preview.suggestions) {
      if (filter && !filter.has(suggestion.tabId)) {
        continue;
      }
      try {
        await this.groups.bindTab(windowId, suggestion.tabId, suggestion.groupId);
        applied += 1;
      } catch (error) {
        skipped += 1;
        if (!isCancelledError(error)) {
          this.logger.warn("wizard.bind_failed", "Could not bind suggested tab", {
            windowId,
            tabId: suggestion.tabId,
            groupId: suggestion.groupId,
            error: String(error),
          });
        }
      }
    }
    this.logger.info("wizard.applied", "Organize wizard applied", {
      windowId,
      applied,
      skipped,
    });
    return { applied, skipped };
  }

  private async compute(windowId: WindowId): Promise<WizardPreview> {
    const snapshot = this.groups.getWindowSnapshot(windowId);
    const suggestions: WizardSuggestion[] = [];
    let unmatched = 0;
    for (const tab of snapshot.ungrouped) {
      if (tab.pinned) {
        continue;
      }
      const rule = await this.rules.match(windowId, tab, { actions: ["assign", "suggest"] });
      if (!rule) {
        unmatched += 1;
        continue;
      }
      const group = this.groups.getGroup(rule.action.groupId);
      if (!group) {
        unmatched += 1;
        continue;
      }
      suggestions.push({
        tabId: tab.tabId,
        title: tab.title || `Tab ${tab.tabId}`,
        kind: tab.kind,
        ruleId: rule.id,
        ruleName: rule.name,
        actionType: rule.action.type,
        groupId: group.id,
        groupName: group.name,
      });
    }
    return { windowId, suggestions, unmatched };
  }
}
