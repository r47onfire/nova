import type { Id } from "./Id";
import { Registry, type RegistryOptions } from "./Registry";

export * from "./Id";
export * from "./Registry";
export * from "./tags";

/**
 * The root registry: every registry is itself an entry here, so mods can create
 * their own registries (not just entries) and other systems can enumerate what
 * registries exist.
 */
export const registryRegistry = new Registry<Registry<unknown>>("nova:root");

/** Create a registry and register it in the root registry. */
export function createRegistry<T>(
    key: Id,
    options: RegistryOptions = {},
): Registry<T> {
    const registry = new Registry<T>(key, options);
    registryRegistry.register(key, registry as Registry<unknown>);
    return registry;
}
