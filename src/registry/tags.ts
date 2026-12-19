import type { Id, TagId } from "./Id";
import type { Entry, Registry } from "./Registry";

/**
 * A registry tag: a named, data-defined set of entries in one registry
 * (Minecraft-style, e.g. all tiles that are climbable). Tag membership is by id
 * and reloadable; members that are not currently registered are skipped when
 * resolving, so a tag file may name entries from mods that are not loaded.
 *
 * Not to be confused with per-object labels on GameObj, which are plain Ids
 * without the `#`.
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
