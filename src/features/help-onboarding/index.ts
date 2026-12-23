import type {
  CommandContribution,
  FeatureContext,
  FeatureModule,
  SlotContribution,
  UiContext,
} from "../../kernel/contracts";
import type { FeatureStorage } from "../../kernel/contracts";
import type { TabPort } from "../../core/ports";
import { openChoiceModal } from "../../ui/modal";

interface HelpData {
  seen: boolean;
}

const DEFAULT_HELP_DATA: HelpData = { seen: false };

let storageRef: FeatureStorage<HelpData> | undefined;

function requireStorage(): FeatureStorage<HelpData> {
  if (!storageRef) {
    throw new Error("help-onboarding service is not ready");
  }
  return storageRef;
}

function el(doc: Document, tag: string, className: string, text?: string): HTMLElement {
  const node = doc.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function button(
  doc: Document,
  className: string,
  label: string,
  onClick: () => void,
): HTMLButtonElement {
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

function list(doc: Document, items: string[]): HTMLElement {
  const ul = doc.createElement("ul");
  ul.className = "gt-guide-list";
  for (const item of items) {
    const li = doc.createElement("li");
    li.textContent = item;
    ul.appendChild(li);
  }
  return ul;
}

async function showWelcome(win: Window, l10n: FeatureContext["l10n"], ui?: UiContext): Promise<void> {
  const storage = requireStorage();
  const result = await openChoiceModal(win, {
    title: l10n.t("grouptab-welcome-title"),
    message: l10n.t("grouptab-welcome-message"),
    options: [
      {
        id: "guide",
        label: l10n.t("grouptab-welcome-open-guide"),
        primary: true,
      },
    ],
    cancelLabel: l10n.t("grouptab-welcome-close"),
  });
  await storage.update((draft) => {
    draft.seen = true;
  });
  if (result?.choice === "guide") {
    ui?.openHub?.("help-onboarding");
  }
}

const commands: CommandContribution[] = [
  {
    id: "help.openGuide",
    title: "grouptab-help-open-guide",
    palette: true,
    async run(_args, ctx) {
      ctx.services.tryGet<UiContext>("ui")?.openHub?.("help-onboarding");
      return true;
    },
  },
  {
    id: "help.showWelcome",
    title: "grouptab-help-show-welcome",
    async run(args, ctx) {
      const windowId = args?.windowId ?? ctx.windowId;
      const tabPort = ctx.services.get<TabPort>("tabPort");
      const win =
        (windowId ? tabPort.getWindow(windowId) : undefined) ??
        tabPort.listWindows()[0]?.window;
      if (!win) {
        return false;
      }
      await showWelcome(win, ctx.l10n, ctx.services.tryGet<UiContext>("ui"));
      return true;
    },
  },
];

const slots: SlotContribution[] = [
  {
    id: "help-onboarding.slot.panel",
    slot: "hub.panels",
    title: "grouptab-guide-title",
    icon: "book",
    priority: 5,
    render(ctx) {
      const doc: Document = ctx.document;
      const l10n = ctx.l10n;
      const details = doc.createElement("details");
      details.className = "gt-details gt-guide";
      details.open = true;
      const summary = doc.createElement("summary");
      summary.appendChild(el(doc, "span", "gt-summary-label", l10n.t("grouptab-guide-title")));
      details.appendChild(summary);

      const body = el(doc, "div", "gt-details-body");
      body.appendChild(el(doc, "div", "gt-guide-intro", l10n.t("grouptab-guide-intro")));

      body.appendChild(el(doc, "div", "gt-guide-section-title", l10n.t("grouptab-guide-basics-title")));
      body.appendChild(
        list(doc, [
          l10n.t("grouptab-guide-basic-collapse"),
          l10n.t("grouptab-guide-basic-solo"),
          l10n.t("grouptab-guide-basic-rename"),
          l10n.t("grouptab-guide-basic-archive"),
          l10n.t("grouptab-guide-basic-preview"),
        ]),
      );

      body.appendChild(
        el(doc, "div", "gt-guide-section-title", l10n.t("grouptab-guide-shortcuts-title")),
      );
      body.appendChild(
        list(doc, [
          l10n.t("grouptab-guide-shortcut-palette"),
          l10n.t("grouptab-guide-shortcut-jump"),
          l10n.t("grouptab-guide-shortcut-cycle"),
        ]),
      );

      body.appendChild(el(doc, "div", "gt-guide-section-title", l10n.t("grouptab-guide-tools-title")));
      body.appendChild(el(doc, "div", "gt-guide-text", l10n.t("grouptab-guide-tools")));

      const actions = el(doc, "div", "gt-section-actions gt-guide-actions");
      actions.appendChild(
        button(doc, "gt-btn gt-guide-open-archive", l10n.t("grouptab-guide-open-archive"), () => {
          void Promise.resolve(ctx.execute("ui.openHub", { tabId: "group-archive" }));
        }),
      );
      actions.appendChild(
        button(doc, "gt-btn gt-guide-open-sync", l10n.t("grouptab-guide-open-sync"), () => {
          void Promise.resolve(ctx.execute("ui.openHub", { tabId: "workspace-sync" }));
        }),
      );
      actions.appendChild(
        button(doc, "gt-btn gt-guide-show-welcome", l10n.t("grouptab-guide-show-welcome"), () => {
          void Promise.resolve(ctx.execute("help.showWelcome", {})).then(() => ctx.refresh?.());
        }),
      );
      body.appendChild(actions);

      body.appendChild(
        el(doc, "div", "gt-guide-section-title", l10n.t("grouptab-guide-extensions-title")),
      );
      body.appendChild(el(doc, "div", "gt-guide-text", l10n.t("grouptab-guide-extensions")));

      details.appendChild(body);
      const wrapper = el(doc, "div", "gt-guide-panel");
      wrapper.appendChild(details);
      return wrapper;
    },
  },
];

export const helpOnboardingFeature: FeatureModule = {
  id: "help-onboarding",
  name: "Guide & Onboarding",
  version: "0.1.0",
  enabledByDefault: true,
  commands,
  slots,
  setup(ctx: FeatureContext) {
    const storage = ctx.storage.namespace<HelpData>("help-onboarding", {
      schemaVersion: 1,
      defaultData: DEFAULT_HELP_DATA,
    });
    storageRef = storage;
    ctx.disposables.addFn(() => {
      if (storageRef === storage) {
        storageRef = undefined;
      }
    });

    const tryShowFirstRun = (): void => {
      try {
        // Do not interrupt the automated smoke run.
        if (Zotero.Prefs.get("extensions.grouptab.m1.selfTest", true) === true) {
          return;
        }
      } catch {
        // Ignore.
      }
      if (storage.get().seen) {
        return;
      }
      const tabPort = ctx.services.tryGet<TabPort>("tabPort");
      const win = tabPort?.listWindows()[0]?.window;
      if (!win) {
        return;
      }
      void showWelcome(win, ctx.l10n, ctx.services.tryGet<UiContext>("ui"));
    };

    ctx.disposables.add(
      ctx.events.on("app:ready", () => {
        setTimeout(() => tryShowFirstRun(), 1000);
      }),
    );
    ctx.logger.info("feature.setup", "help-onboarding ready", {
      seen: storage.get().seen,
    });
  },
};
