import type { Id } from "./Id";
import { Registry, type RegistryOptions } from "./Registry";

/**
 * All registries belonging to one game instance. Internally it is named
 * `${gameId}:root`. It contains itself, since the meta-registry is also a
 * registry.
 */

export class RegistryRegistry extends Registry<Registry<unknown>> {
    readonly gameId: string;

    constructor(gameId: string) {
        super(`${gameId}:root` as Id);
        this.register(this.key, this as Registry<unknown>);
        this.gameId = gameId;
    }

    /** Create a registry under an explicit key and register it in the root. */
    createRegistry<T>(key: Id, options: RegistryOptions = {}): Registry<T> {
        const registry = new Registry<T>(key, options);
        this.register(key, registry as Registry<unknown>);
        return registry;
    }

    /**
     * Create one of the game's built-in registries, keyed under the game id's
     * namespace: `builtinRegistry("component")` creates a registry with key
     * `${gameId}:component`.
     */
    createBuiltin<T>(path: string, options: RegistryOptions = {}): Registry<T> {
        return this.createRegistry<T>(`${this.gameId}:${path}` as Id, options);
    }
    /**
     * Get or create one of the game's built-in registries (see
     * {@link createBuiltin}).
     */
    getBuiltin<T>(path: string, options: RegistryOptions = {}): Registry<T> {
        const existing = this.get(`${this.gameId}:${path}` as Id);
        if (existing) return existing as Registry<T>;
        return this.createBuiltin(path, options);
    }
}
