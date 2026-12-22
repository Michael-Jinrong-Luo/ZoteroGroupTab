import type { ItemFacts, ItemInfo, ItemPort } from "../../core/ports";

/**
 * Read-only Zotero item adapter (Zotero 9 / 10). Only reads item existence and
 * a few fields; never mutates library data.
 */
export class ZoteroItemAdapter implements ItemPort {
  exists(itemID: number): boolean {
    if (!Number.isFinite(itemID)) {
      return false;
    }
    try {
      const items = (Zotero as any).Items;
      if (!items) {
        return false;
      }
      if (typeof items.exists === "function" && !items.exists(itemID)) {
        return false;
      }
      const item = items.get?.(itemID);
      if (!item) {
        return false;
      }
      return !item.deleted;
    } catch {
      return false;
    }
  }

  async getFacts(itemID: number): Promise<ItemFacts | undefined> {
    if (!Number.isFinite(itemID)) {
      return undefined;
    }
    try {
      const item = (Zotero as any).Items?.get?.(itemID);
      if (!item || item.deleted) {
        return undefined;
      }
      const rawTitle = item.getField?.("title") ?? item.getDisplayTitle?.() ?? "";
      const title = String(rawTitle).trim() || `Item ${itemID}`;
      const facts: ItemFacts = {
        itemID,
        title,
        authors: [],
        tags: [],
        collectionIDs: [],
        collectionNames: [],
        hasAnnotations: false,
      };
      const itemType = item.itemType ?? (Zotero as any).ItemTypes?.getName?.(item.itemTypeID);
      if (typeof itemType === "string" && itemType) {
        facts.itemType = itemType;
      }
      try {
        const creators: any[] = Array.isArray(item.getCreators?.()) ? item.getCreators() : [];
        facts.authors = creators
          .map((creator) => {
            if (typeof creator?.lastName === "string" || typeof creator?.firstName === "string") {
              return `${creator.lastName ?? ""}${creator.firstName ? `, ${creator.firstName}` : ""}`.trim();
            }
            return typeof creator?.name === "string" ? creator.name : "";
          })
          .filter(Boolean);
      } catch {
        // Ignore creator errors.
      }
      const date = String(item.getField?.("date") ?? "");
      const yearMatch = /(\d{4})/.exec(date);
      if (yearMatch) {
        facts.year = Number(yearMatch[1]);
      }
      const publication = String(
        item.getField?.("publicationTitle") ??
          item.getField?.("proceedingsTitle") ??
          item.getField?.("bookTitle") ??
          item.getField?.("publisher") ??
          "",
      ).trim();
      if (publication) {
        facts.publication = publication;
      }
      try {
        const tags: any[] = Array.isArray(item.getTags?.()) ? item.getTags() : [];
        facts.tags = tags.map((tag) => String(tag?.tag ?? "")).filter(Boolean);
      } catch {
        // Ignore tag errors.
      }
      try {
        const collectionIDs: number[] = Array.isArray(item.getCollections?.())
          ? item.getCollections().filter((id: unknown) => typeof id === "number")
          : [];
        facts.collectionIDs = collectionIDs;
        facts.collectionNames = collectionIDs
          .map((id) => {
            try {
              return String((Zotero as any).Collections?.get?.(id)?.name ?? "");
            } catch {
              return "";
            }
          })
          .filter(Boolean);
      } catch {
        // Ignore collection errors.
      }
      try {
        if (typeof item.getAnnotations === "function") {
          const annotations = await item.getAnnotations();
          facts.hasAnnotations = Array.isArray(annotations) && annotations.length > 0;
        }
      } catch {
        // Ignore annotation errors.
      }
      return facts;
    } catch {
      return undefined;
    }
  }

  getInfo(itemID: number): ItemInfo | undefined {
    if (!Number.isFinite(itemID)) {
      return undefined;
    }
    try {
      const item = (Zotero as any).Items?.get?.(itemID);
      if (!item) {
        return undefined;
      }
      const rawTitle = item.getField?.("title") ?? item.getDisplayTitle?.() ?? "";
      const title = String(rawTitle).trim() || `Item ${itemID}`;
      const info: ItemInfo = { itemID, title };
      const date = String(item.getField?.("date") ?? "");
      const yearMatch = /(\d{4})/.exec(date);
      if (yearMatch) {
        info.year = Number(yearMatch[1]);
      }
      const dateAdded = item.dateAdded ?? item.getField?.("dateAdded");
      if (typeof dateAdded === "string" && dateAdded) {
        info.dateAdded = dateAdded;
      }
      if (typeof item.itemType === "string") {
        info.itemType = item.itemType;
      }
      return info;
    } catch {
      return undefined;
    }
  }
}
