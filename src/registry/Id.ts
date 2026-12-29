import { NovaError } from "../errors";
import { type Registry } from "./Registry";
/**
 * A namespaced registry id: `"namespace:path"`, where the namespace is normally
 * the id of the mod (or `nova` / the game) that owns the entry.
 *
 * The optional type parameter brands the id with the registry it belongs to, so
 * e.g. a tile id cannot be passed where a component id belongs:
 *
 *     type CompID = Id<"nova:component">;
 *
 * It does not exist at runtime; IDs are always strings.
 */
export type Id<R extends string = string> = `${string}:${string}` & {
    readonly __registry?: R;
};

/**
 * A registry tag id: `"#namespace:path"`. Tags name data-defined sets of
 * entries in a registry (see tags.ts); the `#` is reference syntax, the tag
 * itself registers under the plain id. Entities carry no tags of their own,
 * only a type id -- `is("#game:enemy")` consults the tag registry.
 */
export type TagId<R extends string = string> = `#${string}:${string}` & {
    readonly __registry?: R;
};

/**
 * Reserved prefix for gensym'ed ids given to orphaned entries when a save needs
 * to name them (see {@link Registry.ensureId}). Mods may not register into this
 * namespace.
 */
export const ORPHAN_NAMESPACE = "$orphaned$";

const ID_PATTERN = /^([a-z0-9_.-]+):([a-z0-9_./-]+)$/;

export function parseId(id: string): [namespace: string, path: string] {
    const match = ID_PATTERN.exec(id);
    if (!match) {
        throw new NovaError("nova.id.invalid", [JSON.stringify(id)]);
    }
    return [match[1]!, match[2]!];
}

/**
 * Validate an id for registration. Throws on malformed ids and on ids in the
 * reserved orphan namespace (unless `allowOrphan` is set, which only the save
 * path should do).
 */
export function validateId(
    id: string,
    options: { allowOrphan?: boolean } = {},
): void {
    // ORPHAN_NAMESPACE is deliberately an invalid namespace that won't match so it must be checked
    // manually to throw the specific error
    if (id.startsWith(`${ORPHAN_NAMESPACE}:`)) {
        if (!options.allowOrphan) {
            throw new NovaError("nova.id.reserved_namespace", [
                JSON.stringify(id),
                JSON.stringify(ORPHAN_NAMESPACE),
            ]);
        }
        if (!/^[a-z0-9_./-]+$/.test(id.slice(ORPHAN_NAMESPACE.length + 1))) {
            throw new NovaError("nova.id.invalid", [JSON.stringify(id)]);
        }
        return;
    }
    parseId(id);
}
