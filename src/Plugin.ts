import type Nova from "./index";

export interface NovaPlugin {
    /** Namespaced id, e.g. "nova:physics". */
    id: string;
    load(ctx: Nova): void;
}
