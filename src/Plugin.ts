import type Nova from "./index";
import type { Screen } from "./app/Screen";

export interface NovaPlugin {
    /** Namespaced id, e.g. "nova:physics". */
    id: string;
    /** Once, when plugged into the game: decoders, font formats, etc. */
    load(ctx: Nova): void;
    /**
     * Per screen: systems, components, registries. Screen's constructor runs
     * this for every plugged plugin (before preregister() and the
     * created_screen event, so a screen can still override what a plugin
     * installed), and plug() runs it for screens that already exist when the
     * plugin is plugged late. Must be idempotent per screen.
     */
    loadScreen?(screen: Screen<any, any, any>): void;
}
