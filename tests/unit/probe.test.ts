import { describe, expect, it } from "vitest";
import { collectTabApiInfo } from "../../src/m0/probe";

describe("M0 tab API probe", () => {
  it("reports missing Zotero_Tabs without throwing", () => {
    expect(collectTabApiInfo({} as Window)).toEqual({ available: false });
  });

  it("summarises methods, private tab shape, state, and hooks", () => {
    const fakeTabs = [
      {
        id: "tab-1",
        type: "reader",
        title: "Private title must not be copied",
        data: { itemID: 42, icon: "x" },
        pinned: false,
        closable: true,
        movable: true,
      },
    ];
    const fakeWindow = {
      Zotero_Tabs: {
        windowID: "win-test",
        selectedID: "tab-1",
        selectedType: "reader",
        numTabs: 1,
        _tabs: fakeTabs,
        _loadableTypes: ["reader", "note", "library"],
        tabHooks: { load: { reader() {}, note() {} }, getTitle: { library() {} } },
        select() {},
        close() {},
        getState: () => [
          { type: "reader", title: "Private title", data: { itemID: 42 }, selected: true },
        ],
      },
    } as unknown as Window;

    const info = collectTabApiInfo(fakeWindow) as Record<string, any>;

    expect(info.available).toBe(true);
    expect(info.windowID).toBe("win-test");
    expect(info.methods.select).toBe(true);
    expect(info.methods.close).toBe(true);
    expect(info.methods.setTabData).toBe(false);
    expect(info.privateTabsArray).toBe(true);
    expect(info.privateTabsCount).toBe(1);
    expect(info.firstTabShape.type).toBe("reader");
    expect(info.firstTabShape.dataKeys).toEqual(["itemID", "icon"]);
    expect(info.stateCount).toBe(1);
    expect(info.firstStateKeys).toEqual(["type", "title", "data", "selected"]);
    expect(info.hookActions.load).toEqual(["reader", "note"]);
    expect(JSON.stringify(info)).not.toContain("Private title must not be copied");
  });
});
