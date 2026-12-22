import type { Id } from "../registry/Id";

/**
 * A YACL-like config option: registered once, stays registered. Category and
 * group are path segments of the id (`aelith:controls/movement/jump`), so a
 * config screen is just the registry rendered by path.
 */
export interface ConfigOption<T> {
    /** Default value; user overrides layer on top and persist. */
    default: T;
    get(): T;
    set(value: T): void;
    /** Widget hint for a config screen: "tickbox", "slider", "keybind", ... */
    controller?: string;
    /** Enable/disable, may depend on other options. */
    available?: () => boolean;
    onChange?: (value: T) => void;
}

export type ConfigID = Id<"nova:config">;
