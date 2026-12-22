import type { SlotContent, SlotId } from "../kernel/contracts";
import type { ScopedLogger } from "../kernel/logger";
import type { Registry } from "../kernel/registry";

export interface RenderedSlot {
  container: HTMLElement;
  dispose(): void;
}

/**
 * Renders all contributions registered for a slot into a host-owned container.
 * A throwing contribution renders nothing (or a placeholder in diagnostics)
 * and never breaks the host component.
 */
export function renderSlot(
  doc: Document,
  slot: SlotId,
  context: any,
  registry: Registry,
  logger?: ScopedLogger,
): RenderedSlot {
  const container = doc.createElement("span");
  container.className = "gt-slot";
  container.setAttribute("data-gt-slot", slot);
  const disposers: Array<() => void> = [];

  const slotContext =
    context && typeof context === "object" ? { ...context, document: doc } : { document: doc, value: context };

  for (const contribution of registry.slots(slot)) {
    try {
      if (contribution.when && !contribution.when(slotContext)) {
        continue;
      }
      const content = contribution.render(slotContext);
      const wrapper = doc.createElement("span");
      wrapper.className = "gt-slot-item";
      wrapper.setAttribute("data-gt-owner", contribution.owner);
      wrapper.setAttribute("data-gt-contribution", contribution.id);
      if (content === null || content === undefined) {
        continue;
      }
      if (typeof content === "string") {
        wrapper.textContent = content;
      } else if (content && typeof content === "object" && "nodeType" in content) {
        wrapper.appendChild(content as Node);
      } else if (content && typeof content === "object" && "node" in content) {
        wrapper.appendChild(content.node);
        if (typeof content.dispose === "function") {
          disposers.push(content.dispose);
        }
      }
      if (wrapper.childNodes.length || wrapper.textContent) {
        container.appendChild(wrapper);
      }
    } catch (error) {
      logger?.error("slot.render_failed", String(error), {
        slot,
        contributionId: contribution.id,
        owner: contribution.owner,
      });
    }
  }

  let disposed = false;
  return {
    container,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const fn of disposers.splice(0).reverse()) {
        try {
          fn();
        } catch {
          // Ignore slot cleanup errors.
        }
      }
      try {
        container.remove();
      } catch {
        // Ignore.
      }
    },
  };
}

export function slotContentIsEmpty(content: SlotContent): boolean {
  return content === null || content === undefined || content === "";
}
