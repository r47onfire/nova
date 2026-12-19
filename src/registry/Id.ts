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
 * entries in a registry (see tags.ts). The `#` spelling is reserved for
 * registry tags; per-object labels are plain {@link Id}s.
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
        throw new Error(
            `invalid id ${JSON.stringify(id)}: expected "namespace:path"`,
        );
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
    const { 0: namespace } = parseId(id);
    if (namespace === ORPHAN_NAMESPACE && !options.allowOrphan) {
        throw new Error(
            `id ${JSON.stringify(id)} is in the reserved "${ORPHAN_NAMESPACE}"`,
        );
    }
}

let gensymCounter = 0;

/** A fresh id in the reserved orphan namespace. */
export function gensymId<R extends string = string>(): Id<R> {
    return `${ORPHAN_NAMESPACE}:${gensymCounter++}` as Id<R>;
}
