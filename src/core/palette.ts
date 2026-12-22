import type { Disposable } from "../kernel/contracts";

export interface PaletteContext {
  windowId: string;
}

export interface PaletteItem {
  id: string;
  /** Kind used for the badge and localization key `grouptab-palette-kind-<kind>`. */
  kind: string;
  title: string;
  subtitle?: string;
  keywords?: string;
  run(): void | Promise<void>;
}

export interface PaletteProvider {
  id: string;
  search(query: string, context: PaletteContext): PaletteItem[] | Promise<PaletteItem[]>;
}

/**
 * Quick switcher / command palette contract. Owned by the `quick-switcher`
 * feature and exposed as the `palette` service so other features can add
 * providers without touching the palette UI.
 */
export interface PaletteService {
  registerProvider(provider: PaletteProvider): Disposable;
  providers(): PaletteProvider[];
  search(query: string, context: PaletteContext): Promise<PaletteItem[]>;
}

export function matchesPaletteQuery(text: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) {
    return true;
  }
  const haystack = text.toLowerCase();
  if (haystack.includes(q)) {
    return true;
  }
  // Token matching: every whitespace-separated term must appear.
  const terms = q.split(/\s+/).filter(Boolean);
  return terms.length > 1 && terms.every((term) => haystack.includes(term));
}

export const PALETTE_RESULT_LIMIT = 30;

export interface PaletteRegistryOptions {
  limit?: number;
  onError?: (message: string, error: unknown) => void;
}

/**
 * Kernel-level palette registry. Quick switcher registers its built-in
 * providers and any feature can add providers through the `palette` service;
 * disabling quick switcher removes its providers/UI without losing providers
 * registered by other features.
 */
export class PaletteRegistry implements PaletteService {
  private readonly providersById = new Map<string, PaletteProvider>();
  private readonly limit: number;
  private readonly onError?: (message: string, error: unknown) => void;

  constructor(options: PaletteRegistryOptions = {}) {
    this.limit = options.limit ?? PALETTE_RESULT_LIMIT;
    this.onError = options.onError;
  }

  registerProvider(provider: PaletteProvider): Disposable {
    if (!provider?.id || typeof provider.search !== "function") {
      throw new Error("Palette provider requires an id and search()");
    }
    if (this.providersById.has(provider.id)) {
      throw new Error(`Palette provider '${provider.id}' is already registered`);
    }
    this.providersById.set(provider.id, provider);
    return {
      dispose: () => {
        if (this.providersById.get(provider.id) === provider) {
          this.providersById.delete(provider.id);
        }
      },
    };
  }

  providers(): PaletteProvider[] {
    return [...this.providersById.values()];
  }

  async search(query: string, context: PaletteContext): Promise<PaletteItem[]> {
    const results: PaletteItem[] = [];
    for (const provider of [...this.providersById.values()]) {
      if (results.length >= this.limit) {
        break;
      }
      try {
        const items = await provider.search(query, context);
        for (const item of items) {
          if (results.length >= this.limit) {
            break;
          }
          results.push(item);
        }
      } catch (error) {
        this.onError?.("Palette provider failed", { providerId: provider.id, error: String(error) });
      }
    }
    return results;
  }
}
