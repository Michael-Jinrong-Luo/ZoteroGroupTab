import type { Disposable } from "../../kernel/disposables";
import type {
  Group,
  GroupColorToken,
  GroupId,
  GroupView,
  TabBinding,
  TabId,
  WindowId,
  WindowSnapshot,
} from "../../core/domain/types";
import type { WindowRef } from "../../core/ports";

export interface CreateGroupInput {
  /** Restore path (group archive): keep the original group id when free. */
  id?: GroupId;
  /** Restore path (group archive): keep the original creation timestamp. */
  createdAt?: number;
  name?: string;
  color?: GroupColorToken;
  icon?: string;
  description?: string;
  /** Window used to auto-bind the active tab when bindActive !== false. */
  windowId?: WindowId;
  /** Explicit tab to bind into the new group. */
  tabId?: TabId;
  /** Multiple explicit tabs to bind into the new group (multi-selection). */
  tabIds?: TabId[];
  bindActive?: boolean;
}

export interface GroupPatch {
  name?: string;
  color?: GroupColorToken;
  icon?: string;
  description?: string;
  collapsed?: boolean;
  locked?: boolean;
  parentId?: GroupId;
  order?: number;
}

export interface ReconcileResult {
  windowId: WindowId;
  restored: number;
  orphaned: number;
  unmatched: number;
}

export interface CloseGroupsResult {
  closedTabs: number;
  groups: number;
  undoable: boolean;
}

export interface UndoResult {
  kind: "close" | "delete" | "none";
  restored: number;
}

export interface GroupsService {
  listWindows(): WindowRef[];
  getWindowSnapshot(windowId: WindowId): WindowSnapshot;
  getGroup(groupId: GroupId): Group | undefined;
  getGroupView(windowId: WindowId, groupId: GroupId): GroupView | undefined;
  subscribe(listener: () => void): Disposable;
  reconcileAll(): Promise<void>;
  reconcileWindow(windowId: WindowId): Promise<ReconcileResult>;
  syncLiveTabs(): void;
  detachWindow(windowId: WindowId): void;

  createGroup(input?: CreateGroupInput): Promise<Group>;
  updateGroup(groupId: GroupId, patch: GroupPatch): Promise<Group>;
  reorderGroup(groupId: GroupId, delta: number): Promise<void>;
  deleteGroup(groupId: GroupId): Promise<void>;
  bindTab(windowId: WindowId, tabId: TabId, groupId: GroupId): Promise<TabBinding>;
  bindTabs(
    windowId: WindowId,
    tabIds: TabId[],
    groupId: GroupId,
  ): Promise<{ bound: number; skipped: number }>;
  unbindTab(windowId: WindowId, tabId: TabId, reason?: string): Promise<void>;
  unbindTabs(windowId: WindowId, tabIds: TabId[], reason?: string): Promise<{ unbound: number }>;
  /** Reorders existing members of a group; unlisted members keep their order after the listed ones. */
  reorderGroupMembers(windowId: WindowId, groupId: GroupId, orderedTabIds: TabId[]): Promise<TabId[]>;
  closeGroup(windowId: WindowId, groupId: GroupId): Promise<CloseGroupsResult>;
  closeOtherGroups(windowId: WindowId, groupId: GroupId): Promise<CloseGroupsResult>;
  focusGroup(windowId: WindowId, groupId: GroupId): Promise<void>;
  undoLast(): Promise<UndoResult>;
  getUndoCount(): number;
}
