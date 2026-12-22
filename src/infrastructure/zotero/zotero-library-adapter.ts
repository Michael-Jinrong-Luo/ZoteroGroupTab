import type { CreateCollectionResult, LibraryPort, OpenTarget, SelectedCollection } from "../../core/ports";

function isReadableAttachment(item: any): boolean {
  try {
    if (!item) {
      return false;
    }
    if (typeof item.isPDFAttachment === "function" && item.isPDFAttachment()) {
      return true;
    }
    const contentType = String(item.attachmentContentType ?? "");
    return contentType === "application/pdf" || contentType === "application/epub+zip";
  } catch {
    return false;
  }
}

/**
 * Read-only Zotero library adapter (Zotero 9 / 10): selection and collection
 * inspection plus resolving an item to the PDF/EPUB attachment or note that
 * can be opened as a tab. Uses the main window's ZoteroPane for selection.
 */
export class ZoteroLibraryAdapter implements LibraryPort {
  async getSelectedItemIDs(_windowId: string): Promise<number[]> {
    try {
      const win = (Zotero as any).getMainWindow?.();
      const pane = win?.ZoteroPane;
      if (!pane?.getSelectedItems) {
        return [];
      }
      let items: unknown;
      try {
        items = pane.getSelectedItems(true, { libraryTabOnly: true });
      } catch {
        items = pane.getSelectedItems(true);
      }
      if (!Array.isArray(items)) {
        return [];
      }
      return items.filter((id): id is number => typeof id === "number" && Number.isFinite(id));
    } catch {
      return [];
    }
  }

  async getSelectedCollection(_windowId: string): Promise<SelectedCollection | null> {
    try {
      const win = (Zotero as any).getMainWindow?.();
      const pane = win?.ZoteroPane;
      if (!pane?.getSelectedCollection) {
        return null;
      }
      const selected = pane.getSelectedCollection(true);
      if (!selected) {
        return null;
      }
      const id = typeof selected === "number" ? selected : selected.id;
      if (typeof id !== "number") {
        return null;
      }
      const full = (Zotero as any).Collections?.get?.(id);
      return { id, name: String(full?.name ?? selected?.name ?? `Collection ${id}`) };
    } catch {
      return null;
    }
  }

  async getCollectionInfo(collectionID: number): Promise<SelectedCollection | null> {
    try {
      const collection = (Zotero as any).Collections?.get?.(collectionID);
      if (!collection) {
        return null;
      }
      return { id: collectionID, name: String(collection.name ?? `Collection ${collectionID}`) };
    } catch {
      return null;
    }
  }

  async getCollectionItemIDs(collectionID: number): Promise<number[]> {
    try {
      const collection = (Zotero as any).Collections?.get?.(collectionID);
      if (!collection?.getChildItems) {
        return [];
      }
      try {
        await collection.loadDataType?.("childItems");
      } catch {
        // Data may already be loaded.
      }
      const ids = collection.getChildItems(true);
      return Array.isArray(ids)
        ? ids.filter((id: unknown): id is number => typeof id === "number" && Number.isFinite(id))
        : [];
    } catch {
      return [];
    }
  }

  async resolveTopLevelItemID(itemID: number): Promise<number | undefined> {
    try {
      const item = (Zotero as any).Items?.get?.(itemID);
      if (!item || item.deleted) {
        return undefined;
      }
      if (typeof item.isAttachment === "function" && item.isAttachment()) {
        return typeof item.parentItemID === "number" ? item.parentItemID : undefined;
      }
      if (typeof item.isNote === "function" && item.isNote()) {
        return item.id;
      }
      if (typeof item.isRegularItem === "function" && item.isRegularItem()) {
        return item.id;
      }
      if (typeof item.isAnnotation === "function" && item.isAnnotation()) {
        const parent = item.parentItemID;
        if (typeof parent !== "number") {
          return undefined;
        }
        const parentItem = (Zotero as any).Items?.get?.(parent);
        return typeof parentItem?.parentItemID === "number" ? parentItem.parentItemID : parentItem?.id;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  async createCollection(name: string, itemIDs: number[]): Promise<CreateCollectionResult | null> {
    try {
      const unique = [...new Set(itemIDs.filter((id) => Number.isFinite(id)))].filter((id) => {
        const item = (Zotero as any).Items?.get?.(id);
        return Boolean(item) && !item.deleted && !(item.isAttachment?.() === true);
      });
      let created: CreateCollectionResult | null = null;
      await (Zotero as any).DB.executeTransaction(async () => {
        const collection = new (Zotero as any).Collection();
        collection.name = name;
        collection.libraryID = (Zotero as any).Libraries.userLibraryID;
        await collection.save();
        if (unique.length) {
          await collection.addItems(unique);
        }
        created = { id: collection.id, name: String(collection.name), added: unique.length };
      });
      return created;
    } catch (error) {
      try {
        Zotero.debug(`Group Tab createCollection failed: ${String(error)}`);
      } catch {
        // Ignore.
      }
      return null;
    }
  }

  async addItemsToCollection(
    collectionID: number,
    itemIDs: number[],
  ): Promise<{ added: number } | null> {
    try {
      let added = 0;
      await (Zotero as any).DB.executeTransaction(async () => {
        const collection = (Zotero as any).Collections?.get?.(collectionID);
        if (!collection) {
          throw new Error("Collection not found");
        }
        try {
          await collection.loadDataType?.("childItems");
        } catch {
          // Data may already be loaded.
        }
        const before = new Set<number>(
          Array.isArray(collection.getChildItems?.(true)) ? collection.getChildItems(true) : [],
        );
        const unique = [...new Set(itemIDs.filter((id) => Number.isFinite(id)))].filter((id) => {
          const item = (Zotero as any).Items?.get?.(id);
          return Boolean(item) && !item.deleted && !(item.isAttachment?.() === true);
        });
        const toAdd = unique.filter((id) => !before.has(id));
        if (toAdd.length) {
          await collection.addItems(toAdd);
        }
        added = toAdd.length;
      });
      return { added };
    } catch (error) {
      try {
        Zotero.debug(`Group Tab addItemsToCollection failed: ${String(error)}`);
      } catch {
        // Ignore.
      }
      return null;
    }
  }

  async createNote(options: { title?: string; html?: string }): Promise<number | undefined> {
    try {
      const title = (options.title ?? "").trim() || "Project note";
      const escape = (value: string): string =>
        value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const html = options.html ?? `<h1>${escape(title)}</h1><p></p>`;
      const note = new (Zotero as any).Item("note");
      note.setNote(html);
      note.libraryID = (Zotero as any).Libraries.userLibraryID;
      await note.saveTx();
      return typeof note.id === "number" ? note.id : undefined;
    } catch {
      return undefined;
    }
  }

  async resolveOpenTarget(itemID: number): Promise<OpenTarget | null> {
    try {
      const item = (Zotero as any).Items?.get?.(itemID);
      if (!item || item.deleted) {
        return null;
      }
      const titleOf = (target: any, fallback: string): string =>
        String(target?.getField?.("title") ?? target?.getDisplayTitle?.() ?? "").trim() || fallback;
      if (typeof item.isNote === "function" && item.isNote()) {
        return { itemID, kind: "note", title: titleOf(item, `Note ${itemID}`) };
      }
      if (typeof item.isAttachment === "function" && item.isAttachment()) {
        if (isReadableAttachment(item)) {
          return { itemID, kind: "reader", title: titleOf(item, `Attachment ${itemID}`) };
        }
        return null;
      }
      if (typeof item.isRegularItem === "function" && item.isRegularItem()) {
        const attachment =
          typeof item.getBestAttachment === "function" ? await item.getBestAttachment() : null;
        if (attachment && isReadableAttachment(attachment)) {
          return {
            itemID: attachment.id,
            kind: "reader",
            title: titleOf(item, `Item ${itemID}`),
          };
        }
        return null;
      }
      return null;
    } catch {
      return null;
    }
  }
}
