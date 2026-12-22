export const M0_SELFTEST_ID = "grouptab-m0-selftest";

export interface SelfTestMarker {
  selftestId: string;
  launchCount: number;
  updatedAt: string;
}

export interface PreviousSelfTestMarker {
  present: boolean;
  launchCount: number;
}

/**
 * Reads the marker written by a previous launch. Prefers the library tab but
 * falls back to any tab that carries the marker.
 */
export function readSelfTestMarker(tabApi: any): PreviousSelfTestMarker {
  try {
    const tabs: any[] = Array.isArray(tabApi?._tabs) ? tabApi._tabs : [];
    const ordered = [
      ...tabs.filter((tab) => tab?.id === "zotero-pane"),
      ...tabs.filter((tab) => tab?.id !== "zotero-pane"),
    ];
    for (const tab of ordered) {
      const marker = tab?.data?.groupTab;
      if (marker && marker.selftestId === M0_SELFTEST_ID) {
        return {
          present: true,
          launchCount:
            typeof marker.launchCount === "number" && Number.isFinite(marker.launchCount)
              ? marker.launchCount
              : 0,
        };
      }
    }
  } catch {
    // Fall through to absent.
  }
  return { present: false, launchCount: 0 };
}

export function makeSelfTestMarker(
  previous: PreviousSelfTestMarker,
  now: string = new Date().toISOString(),
): SelfTestMarker {
  return {
    selftestId: M0_SELFTEST_ID,
    launchCount: previous.launchCount + 1,
    updatedAt: now,
  };
}

/** Checks that Zotero's on-disk session.json contains the marker. */
export function sessionContainsMarker(session: unknown, id: string = M0_SELFTEST_ID): boolean {
  if (!session || typeof session !== "object") {
    return false;
  }
  const windows = (session as { windows?: unknown }).windows;
  if (!Array.isArray(windows)) {
    return false;
  }
  return windows.some((pane) => {
    const tabs = (pane as { tabs?: unknown })?.tabs;
    if (!Array.isArray(tabs)) {
      return false;
    }
    return tabs.some((tab) => {
      const groupTab = (tab as { data?: { groupTab?: unknown } })?.data?.groupTab;
      return Boolean(groupTab && typeof groupTab === "object" && (groupTab as any).selftestId === id);
    });
  });
}
