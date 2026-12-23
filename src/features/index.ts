import type { FeatureModule } from "../kernel/contracts";
import { batchOpenFeature } from "./batch-open";
import { collectionSyncFeature } from "./collection-sync";
import { groupArchiveFeature } from "./group-archive";
import { coreUiFeature } from "./core-ui";
import { diagnosticsFeature } from "./diagnostics";
import { focusModeFeature } from "./focus-mode";
import { duplicateTabsFeature } from "./duplicate-tabs";
import { groupCollapseFeature } from "./group-collapse";
import { groupHotkeysFeature } from "./group-hotkeys";
import { groupLockFeature } from "./group-lock";
import { groupNotesFeature } from "./group-notes";
import { groupSortFeature } from "./group-sort";
import { groupsCoreFeature } from "./groups-core";
import { organizeWizardFeature } from "./organize-wizard";
import { quickSwitcherFeature } from "./quick-switcher";
import { settingsPaneFeature } from "./settings-pane";
import { readingQueueFeature } from "./reading-queue";
import { recoveryCenterFeature } from "./recovery-center";
import { rulesFeature } from "./rules";
import { tabMenuFeature } from "./tab-menu";
import { workspacesFeature } from "./workspaces";
import { workspaceSyncFeature } from "./workspace-sync";
import { helpOnboardingFeature } from "./help-onboarding";

/**
 * Feature modules in registration order. Dependencies are resolved
 * topologically by FeatureManager; this list is the single place where a new
 * feature is added ("open window": module + contributions, no core changes).
 */
export const FEATURE_MODULES: FeatureModule[] = [
  coreUiFeature,
  settingsPaneFeature,
  groupsCoreFeature,
  groupCollapseFeature,
  groupLockFeature,
  tabMenuFeature,
  groupSortFeature,
  duplicateTabsFeature,
  batchOpenFeature,
  quickSwitcherFeature,
  groupHotkeysFeature,
  recoveryCenterFeature,
  workspacesFeature,
  workspaceSyncFeature,
  helpOnboardingFeature,
  readingQueueFeature,
  rulesFeature,
  organizeWizardFeature,
  focusModeFeature,
  groupNotesFeature,
  collectionSyncFeature,
  groupArchiveFeature,
  diagnosticsFeature,
];
