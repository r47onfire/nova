import type { Id, TagId } from "./Id";
import type { Entry, Registry } from "./Registry";

/**
 * A registry tag: a named, data-defined set of entries in one registry
 * (Minecraft-style, e.g. all tiles that are climbable). Tag membership is by id
 * and reloadable; members that are not currently registered are skipped when
 * resolving, so a tag file may name entries from mods that are not loaded.
 *
 * The `#` spelling is a tag _reference_; the tag itself is registered under the
 * plain id (`#game:enemy` is the entry `game:enemy` in a tag registry), exactly
 * as in Minecraft. There are no per-object tags: an entity carries only its
 * type id, and `is("#game:enemy")` consults the screen's tag registry (see
 * EntityTagDef below), so redefining a tag changes membership for every
 * existing entity at once.
 */
export class TagSet<T> extends Set<Id> {
    readonly id: TagId;
    readonly #registry: Registry<T>;

    constructor(registry: Registry<T>, id: TagId, members: Iterable<Id> = []) {
        super(members);
        this.#registry = registry;
        this.id = id;
    }

    /** Currently-registered member entries; missing ids are skipped. */
    getAll(): Entry<T>[] {
        const resolved: Entry<T>[] = [];
        for (const id of this) {
            const entry = this.#registry.entry(id);
            if (entry) resolved.push(entry);
        }
        return resolved;
    }
}

/**
 * One entity tag definition, as stored in a screen's entity-tag registry
 * (`screen.entityTags`, keyed by the plain id: `#game:enemy` is stored under
 * `game:enemy`). Plain data so tag files can reload it: `types` are entity type
 * ids in the tag, `includes` are other tags (`#...`) whose types are also in
 * this tag, transitively. Unknown types/tags simply match nothing, so a tag may
 * name types from mods that are not loaded.
 */
export interface EntityTagDef {
    types: readonly Id[];
    includes: readonly TagId[];
}

/** Registry key for a tag reference: `#game:enemy` -> `game:enemy`. */
export const tagRegistryKey = (tag: TagId): Id => tag.slice(1) as Id;

/**
 * Whether entity type `type` is in tag `tag`, resolving includes transitively.
 * Cycles terminate (a tag already being resolved contributes nothing more).
 * Consults the registry on every call: registry-wins, no per-entity caching to
 * invalidate on reload.
 */
export const entityTagContains = (
    tags: Registry<EntityTagDef>,
    tag: TagId,
    type: Id,
    seen: Set<TagId> = new Set(),
): boolean => {
    if (seen.has(tag)) return false;
    seen.add(tag);
    const def = tags.get(tagRegistryKey(tag));
    if (!def) return false;
    const types = def.types;
    for (let i = 0; i < types.length; i++) if (types[i] === type) return true;
    const includes = def.includes;
    for (let i = 0; i < includes.length; i++)
        if (entityTagContains(tags, includes[i]!, type, seen)) return true;
    return false;
};
