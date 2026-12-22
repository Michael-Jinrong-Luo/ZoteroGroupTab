import { describe, expect, it } from "vitest";
import {
  M0_SELFTEST_ID,
  makeSelfTestMarker,
  readSelfTestMarker,
  sessionContainsMarker,
} from "../../src/m0/selftest";

describe("M0 self-test helpers", () => {
  it("reads a marker from the library tab first and counts launches", () => {
    const tabApi = {
      _tabs: [
        { id: "tab-2", data: { groupTab: { selftestId: M0_SELFTEST_ID, launchCount: 9 } } },
        {
          id: "zotero-pane",
          data: { groupTab: { selftestId: M0_SELFTEST_ID, launchCount: 2 } },
        },
      ],
    };
    const previous = readSelfTestMarker(tabApi);
    expect(previous).toEqual({ present: true, launchCount: 2 });
    expect(makeSelfTestMarker(previous, "2026-12-21T00:00:00.000Z")).toEqual({
      selftestId: M0_SELFTEST_ID,
      launchCount: 3,
      updatedAt: "2026-12-21T00:00:00.000Z",
    });
  });

  it("returns absent for missing or unrelated tab data", () => {
    expect(readSelfTestMarker({})).toEqual({ present: false, launchCount: 0 });
    expect(
      readSelfTestMarker({
        _tabs: [{ id: "zotero-pane", data: { groupTab: { groupId: "group-1" } } }],
      }),
    ).toEqual({ present: false, launchCount: 0 });
  });

  it("detects the marker in a serialized session", () => {
    const session = {
      windows: [
        {
          type: "pane",
          tabs: [
            {
              type: "library",
              data: { icon: "library", groupTab: { selftestId: M0_SELFTEST_ID, launchCount: 1 } },
            },
          ],
        },
      ],
    };
    expect(sessionContainsMarker(session)).toBe(true);
    expect(sessionContainsMarker({ windows: [{ tabs: [{ data: {} }] }] })).toBe(false);
    expect(sessionContainsMarker(null)).toBe(false);
  });
});
