import type { FeatureStorage, L10n } from "../../kernel/contracts";
import type { ItemPort, LibraryPort, TabPort } from "../../core/ports";
import type { ScopedLogger } from "../../kernel/logger";
import type { GroupsService } from "../groups-core/types";

export interface GroupNoteBinding {
  groupId: string;
  noteItemID: number;
  boundAt: number;
}

export interface GroupNotesData {
  bindings: Record<string, GroupNoteBinding>;
}

export const DEFAULT_GROUP_NOTES_DATA: GroupNotesData = { bindings: {} };

export interface GroupNotesServiceOptions {
  storage: FeatureStorage<GroupNotesData>;
  groups: GroupsService;
  tabPort: TabPort;
  itemPort: ItemPort;
  library: LibraryPort;
  logger: ScopedLogger;
  l10n: L10n;
  now?: () => number;
}

export interface OpenNoteResult {
  tabId: string;
  noteItemID: number;
  reused: boolean;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Group project notes: binds one Zotero note item to a group as its project
 * home note (`ext['group-notes']`). Deleting a group only removes the
 * binding; the Zotero note is never deleted.
 */
export class GroupNotesService {
  private readonly storage: FeatureStorage<GroupNotesData>;
  private readonly groups: GroupsService;
  private readonly tabPort: TabPort;
  private readonly itemPort: ItemPort;
  private readonly library: LibraryPort;
  private readonly logger: ScopedLogger;
  private readonly l10n: L10n;
  private readonly now: () => number;

  constructor(options: GroupNotesServiceOptions) {
    this.storage = options.storage;
    this.groups = options.groups;
    this.tabPort = options.tabPort;
    this.itemPort = options.itemPort;
    this.library = options.library;
    this.logger = options.logger;
    this.l10n = options.l10n;
    this.now = options.now ?? (() => Date.now());
  }

  list(): GroupNoteBinding[] {
    return Object.values(this.storage.get().bindings);
  }

  get(groupId: string): GroupNoteBinding | undefined {
    return this.storage.get().bindings[groupId];
  }

  private async assertNoteItem(noteItemID: number): Promise<void> {
    if (!Number.isFinite(noteItemID) || !this.itemPort.exists(noteItemID)) {
      throw new Error(this.l10n.t("grouptab-group-notes-missing"));
    }
    const info = this.itemPort.getInfo(noteItemID);
    const facts = await this.itemPort.getFacts(noteItemID);
    const itemType = facts?.itemType ?? info?.itemType;
    if (itemType !== "note") {
      throw new Error(this.l10n.t("grouptab-group-notes-not-note"));
    }
  }

  async bind(groupId: string, noteItemID: number): Promise<GroupNoteBinding> {
    if (!this.groups.getGroup(groupId)) {
      throw new Error("Group not found");
    }
    await this.assertNoteItem(noteItemID);
    const binding: GroupNoteBinding = { groupId, noteItemID, boundAt: this.now() };
    await this.storage.update((draft) => {
      draft.bindings[groupId] = binding;
    });
    this.logger.info("groupNotes.bound", "Project note bound to group", {
      groupId,
      noteItemID,
    });
    return binding;
  }

  async bindCurrent(windowId: string, groupId: string): Promise<GroupNoteBinding> {
    const snapshot = this.groups.getWindowSnapshot(windowId);
    const selected = snapshot.liveTabs.find((tab) => tab.selected);
    if (!selected || selected.kind !== "note" || selected.itemID === undefined) {
      throw new Error(this.l10n.t("grouptab-group-notes-not-note"));
    }
    return this.bind(groupId, selected.itemID);
  }

  async createForGroup(groupId: string): Promise<GroupNoteBinding> {
    const group = this.groups.getGroup(groupId);
    if (!group) {
      throw new Error("Group not found");
    }
    const title = `${this.l10n.t("grouptab-group-notes-untitled")} — ${group.name}`;
    const html = `<h1>${escapeHtml(group.name)}</h1><p></p>`;
    const noteItemID = await this.library.createNote({ title, html });
    if (!noteItemID) {
      throw new Error(this.l10n.t("grouptab-group-notes-open-failed"));
    }
    const binding = await this.bind(groupId, noteItemID);
    this.logger.info("groupNotes.created", "Project note created and bound", {
      groupId,
      noteItemID,
    });
    return binding;
  }

  async unbind(groupId: string): Promise<boolean> {
    let removed = false;
    await this.storage.update((draft) => {
      if (draft.bindings[groupId]) {
        delete draft.bindings[groupId];
        removed = true;
      }
    });
    if (removed) {
      this.logger.info("groupNotes.unbound", "Project note unbound from group", { groupId });
    }
    return removed;
  }

  async open(groupId: string, windowId: string): Promise<OpenNoteResult> {
    const binding = this.get(groupId);
    if (!binding) {
      throw new Error(this.l10n.t("grouptab-group-notes-none"));
    }
    if (!this.itemPort.exists(binding.noteItemID)) {
      throw new Error(this.l10n.t("grouptab-group-notes-missing"));
    }
    const existing = this.tabPort
      .listTabs(windowId)
      .find((tab) => tab.kind === "note" && tab.itemID === binding.noteItemID);
    if (existing) {
      await this.tabPort.select(windowId, existing.tabId);
      this.logger.info("groupNotes.opened", "Project note tab selected", {
        groupId,
        noteItemID: binding.noteItemID,
        tabId: existing.tabId,
        reused: true,
      });
      return { tabId: existing.tabId, noteItemID: binding.noteItemID, reused: true };
    }
    const title =
      this.itemPort.getInfo(binding.noteItemID)?.title ??
      this.l10n.t("grouptab-group-notes-untitled");
    const tabId = await this.tabPort.openTab(windowId, {
      kind: "note",
      itemID: binding.noteItemID,
      title,
    });
    if (!tabId) {
      throw new Error(this.l10n.t("grouptab-group-notes-open-failed"));
    }
    await this.tabPort.select(windowId, tabId);
    this.logger.info("groupNotes.opened", "Project note opened in a tab", {
      groupId,
      noteItemID: binding.noteItemID,
      tabId,
      reused: false,
    });
    return { tabId, noteItemID: binding.noteItemID, reused: false };
  }

  /** Called when a group is deleted: removes only the binding, never the note. */
  async handleGroupDeleted(groupId: string): Promise<void> {
    const binding = this.get(groupId);
    if (!binding) {
      return;
    }
    await this.unbind(groupId);
    this.logger.info("groupNotes.group_deleted_unbind", "Group deleted; note binding removed", {
      groupId,
      noteItemID: binding.noteItemID,
    });
  }
}
