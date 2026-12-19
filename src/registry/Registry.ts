import { EventDispatcher } from "@r47onfire/game-math";
import { ORPHAN_NAMESPACE, validateId, type Id } from "./Id";

/**
 * One registered thing. Holders and game objects reference the Entry object
 * directly, never just the id, so removing an entry from its registry does not
 * break anything that is using it: the entry becomes orphaned (unfindable by
 * id, alive while referenced) and the garbage collector is the refcount.
 */
export class Entry<T> {
    /** The id this entry is currently registered under, or null if orphaned. */
    id: Id | null;
    /** The most recent id this entry was registered under. */
    lastId: Id;
    readonly value: T;
    /** Pinned entries refuse removal instead of orphaning. */
    readonly pinned: boolean;

    constructor(id: Id, value: T, pinned: boolean) {
        this.id = id;
        this.lastId = id;
        this.value = value;
        this.pinned = pinned;
    }

    get orphaned(): boolean {
        return this.id === null;
    }
}

/**
 * A lazy reference to a registry entry. A holder created before its entry is
 * registered binds when the entry appears; a holder whose entry is removed
 * keeps pointing at the (now orphaned) entry.
 */
export class Holder<T> {
    readonly id: Id;
    #entry: Entry<T> | null = null;

    constructor(id: Id) {
        this.id = id;
    }

    /** @internal Called by the registry when the entry registers. */
    bind(entry: Entry<T>): void {
        this.#entry = entry;
    }

    isBound(): boolean {
        return this.#entry !== null;
    }

    /** The entry, or null if it has never been registered. */
    entry(): Entry<T> | null {
        return this.#entry;
    }

    get(): T {
        if (this.#entry === null) {
            throw new Error(
                `holder for ${JSON.stringify(this.id)} is not bound: ` +
                    `nothing has registered that id (yet)`,
            );
        }
        return this.#entry.value;
    }
}

export interface RegistryOptions {
    /** Whether this registry syncs to multiplayer guests. */
    synced?: boolean;
    /**
     * Id of a fallback entry returned by get() for unknown ids (Minecraft's
     * defaulted registries, e.g. air).
     */
    defaultId?: Id;
}

export interface RegisterOptions {
    /** Refuse removal (throw) instead of orphaning. For engine-core entries. */
    pinned?: boolean;
}

export interface RegistryEvents<T> {
    register: Entry<T>;
    remove: Entry<T>;
}

/**
 * A dynamic registry: entries can be registered and removed at any time. There
 * is no registration phase and no freeze; load-order safety comes from holders
 * binding late and from onRegister/onRemove listeners.
 */
export class Registry<T> extends EventDispatcher<RegistryEvents<T>> {
    readonly key: Id;
    readonly synced: boolean;
    readonly #defaultId: Id | undefined;
    #entries = new Map<Id, Entry<T>>();
    /**
     * Entries in registration order, for allocation-free iteration in hot code.
     * Copy-on-write: register/remove replace the array, so a list someone is
     * iterating never changes under them.
     */
    #entryList: readonly Entry<T>[] = [];
    #gensymCounter = 0;
    #waitingHolders = new Map<Id, Set<Holder<T>>>();

    constructor(key: Id, options: RegistryOptions = {}) {
        super();
        validateId(key);
        this.key = key;
        this.synced = options.synced ?? false;
        this.#defaultId = options.defaultId;
    }

    /**
     * Register a value under an id and return a holder for it. Throws if the id
     * is already registered (remove it first; the old entry orphans and its
     * holders keep it).
     */
    register(id: Id, value: T, options: RegisterOptions = {}): Holder<T> {
        validateId(id);
        if (this.#entries.has(id)) {
            throw new Error(
                `${JSON.stringify(id)} is already registered in ` +
                    `${JSON.stringify(this.key)}; remove it before re-registering`,
            );
        }
        const entry = new Entry(id, value, options.pinned ?? false);
        this.#entries.set(id, entry);
        this.#entryList = [...this.#entryList, entry];
        const waiting = this.#waitingHolders.get(id);
        if (waiting) {
            for (const holder of waiting) holder.bind(entry);
            this.#waitingHolders.delete(id);
        }
        this.emit("register", entry);
        const holder = new Holder<T>(id);
        holder.bind(entry);
        return holder;
    }

    /**
     * Remove an entry by id. The entry becomes orphaned if things are still
     * using it. Returns false if the id was not registered. Throws if the entry
     * is pinned.
     */
    remove(id: Id): boolean {
        const entry = this.#entries.get(id);
        if (!entry) return false;
        if (entry.pinned) {
            throw new Error(
                `cannot remove pinned entry ${JSON.stringify(id)} from ` +
                    `${JSON.stringify(this.key)}`,
            );
        }
        this.#entries.delete(id);
        this.#entryList = this.#entryList.filter((e) => e !== entry);
        entry.id = null;
        this.emit("remove", entry);
        return true;
    }

    has(id: Id): boolean {
        return this.#entries.has(id);
    }

    /** The entry registered under an id, or undefined. */
    entry(id: Id): Entry<T> | undefined {
        return this.#entries.get(id);
    }

    /** The value registered under an id (or the default entry's value). */
    get(id: Id): T | undefined {
        const entry =
            this.#entries.get(id) ??
            (this.#defaultId && this.#entries.get(this.#defaultId));
        return entry?.value;
    }

    getOrThrow(id: Id): T {
        const value = this.get(id);
        if (value === undefined) {
            throw new Error(
                `no entry ${JSON.stringify(id)} in registry ` +
                    `${JSON.stringify(this.key)}`,
            );
        }
        return value;
    }

    /**
     * A holder for an id, bound immediately if the entry exists, or when it
     * registers later.
     */
    holder(id: Id): Holder<T> {
        const holder = new Holder<T>(id);
        const entry = this.#entries.get(id);
        if (entry) {
            holder.bind(entry);
        } else {
            let waiting = this.#waitingHolders.get(id);
            if (!waiting) {
                waiting = new Set();
                this.#waitingHolders.set(id, waiting);
            }
            waiting.add(holder);
        }
        return holder;
    }

    keys(): IterableIterator<Id> {
        return this.#entries.keys();
    }

    entries(): IterableIterator<Entry<T>> {
        return this.#entries.values();
    }

    /**
     * Entries in registration order as an array, for hot loops: iterate it with
     * an index loop and nothing allocates (entries() makes an iterator). The
     * array is a snapshot -- registering or removing during iteration does not
     * affect the list being iterated.
     */
    getList(): readonly Entry<T>[] {
        return this.#entryList;
    }

    get size(): number {
        return this.#entries.size;
    }

    /**
     * The id a save should use to name this entry. Registered entries keep
     * their id; an orphaned entry is silently reinserted under a gensym'ed id
     * in the reserved orphan namespace, so the save can reference it and
     * loading reconstructs it under that id.
     */
    ensureId(entry: Entry<T>): Id {
        if (entry.id !== null) return entry.id;
        let id: Id;
        do {
            id = `${ORPHAN_NAMESPACE}:${this.#gensymCounter++}` as Id;
        } while (this.#entries.has(id));
        entry.id = id;
        entry.lastId = id;
        this.#entries.set(id, entry);
        this.#entryList = [...this.#entryList, entry];
        this.emit("register", entry);
        return id;
    }

    /** All registered ids, for the multiplayer join manifest. */
    manifest(): Id[] {
        return [...this.#entries.keys()];
    }
}
