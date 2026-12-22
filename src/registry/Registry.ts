import { NovaError } from "../errors";
import { EventDispatcher } from "@r47onfire/game-math";
import { ORPHAN_NAMESPACE, validateId, type Id } from "./Id";
import { transact, put, del, getAllKeysValues } from "lib0/indexeddb";
import { sloink, unsloink } from "sloink";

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
            throw new NovaError("nova.registry.unbound_holder", [
                JSON.stringify(this.id),
            ]);
        }
        return this.#entry.value;
    }
}

export interface RegistryOptions {
    /** Whether this registry syncs to multiplayer guests. */
    synced?: boolean;
    /**
     * Persist entries to IndexedDB (one shared store, keys prefixed by registry
     * key -- a store per registry cannot be created after the database exists
     * without a version bump), values sloink-encoded so
     * Date/Map/Set/circular/prototypes survive. Loading is async -- holders
     * bind late, `loaded` resolves when done. Keep values small (config values,
     * mod metadata).
     */
    persistent?: boolean;
    /**
     * Id of a fallback entry returned by get() for unknown ids (Minecraft's
     * defaulted registries, e.g. air).
     */
    defaultId?: Id;
}

export interface RegisterOptions {
    /** Refuse removal (throw) instead of orphaning. For engine-core entries. */
    pinned?: boolean;
    /**
     * Allow the reserved orphan namespace. Only the persistent-load path should
     * set this, to reconstruct entries ensureId() reinserted.
     *
     * @internal
     */
    allowOrphan?: boolean;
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
        this.persistent = options.persistent ?? false;
        this.loaded = this.persistent ? this.#load() : Promise.resolve();
    }
    readonly persistent: boolean;
    /** Resolves when stored entries have loaded (immediately if not persistent). */
    readonly loaded: Promise<void>;
    #db: Promise<IDBDatabase> | undefined;
    #loading = false;
    /** Storage key prefix: registry key, then entry id. Ids contain no dollar sign. */
    get #prefix(): string {
        return `${this.key}$`;
    }
    async #store(access: "readwrite" | "readonly") {
        this.#db ??= new Promise<IDBDatabase>((resolve, reject) => {
            // Version 2: single "entries" store. Version 1 had one store
            // per registry, which silently never created stores for any
            // registry after the first; migrate those stores' entries.
            const req = indexedDB.open("nova-registries", 2);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains("entries"))
                    db.createObjectStore("entries");
                const tx = req.transaction!;
                const entries = tx.objectStore("entries");
                for (const name of Array.from(db.objectStoreNames)) {
                    if (name === "entries") continue;
                    const cursorReq = tx.objectStore(name).openCursor();
                    cursorReq.onsuccess = () => {
                        const cursor = cursorReq.result;
                        if (cursor) {
                            entries.put(cursor.value, `${name}\n${cursor.key}`);
                            cursor.continue();
                        } else db.deleteObjectStore(name);
                    };
                }
            };
            req.onsuccess = () => {
                const db = req.result;
                db.onversionchange = () => db.close();
                resolve(db);
            };
            req.onerror = () => reject(req.error);
        });
        return transact(await this.#db, ["entries"], access)[0]!;
    }
    async #load(): Promise<void> {
        try {
            const store = await this.#store("readonly");
            const pairs = await getAllKeysValues(
                store,
                IDBKeyRange.bound(this.#prefix, `${this.#prefix}\uffff`),
            );
            this.#loading = true;
            try {
                for (const { k, v } of pairs) {
                    try {
                        this.register(
                            (k as string).slice(this.#prefix.length) as Id,
                            unsloink(v) as T,
                            {
                                allowOrphan: true,
                            },
                        );
                    } catch {
                        // skip the bad entry, keep loading the rest
                    }
                }
            } finally {
                this.#loading = false;
            }
        } catch {
            // IndexedDB unavailable: start empty
        }
    }
    /**
     * Persist current entries. Called automatically on
     * register/remove/ensureId; call it yourself after mutating a value in
     * place (e.g. toggling a mod record's `enabled`). Fire-and-forget; throws
     * synchronously if a value cannot be sloinked.
     */
    save(): void {
        if (!this.persistent || this.#loading) return;
        const encoded: [string, unknown][] = [];
        for (const entry of this.#entryList)
            if (entry.id !== null)
                encoded.push([this.#prefix + entry.id, sloink(entry.value)]);
        this.#store("readwrite")
            .then(async (store) => {
                for (const [id, value] of encoded)
                    await put(store, value as any, id);
            })
            .catch(() => {
                // storage unavailable: persistence is best-effort
            });
    }
    #deleteStored(id: Id): void {
        if (!this.persistent || this.#loading) return;
        this.#store("readwrite")
            .then((store) => del(store, this.#prefix + id))
            .catch(() => {});
    }
    /**
     * Register a value under an id and return a holder for it. Throws if the id
     * is already registered (remove it first; the old entry orphans and its
     * holders keep it).
     */
    register(id: Id, value: T, options: RegisterOptions = {}): Holder<T> {
        validateId(id, { allowOrphan: options.allowOrphan });
        if (this.persistent) {
            // Reject up front: one non-serializable value would otherwise
            // silently poison every later save of the whole registry.
            try {
                sloink(value);
            } catch (e) {
                throw new NovaError(
                    "nova.registry.not_serializable",
                    [JSON.stringify(id), JSON.stringify(this.key)],
                    undefined,
                    [],
                    { cause: e },
                );
            }
        }
        if (this.#entries.has(id)) {
            throw new NovaError("nova.registry.duplicate", [
                JSON.stringify(id),
                JSON.stringify(this.key),
            ]);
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
        this.save();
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
            throw new NovaError("nova.registry.pinned", [
                JSON.stringify(id),
                JSON.stringify(this.key),
            ]);
        }
        this.#entries.delete(id);
        this.#entryList = this.#entryList.filter((e) => e !== entry);
        entry.id = null;
        this.emit("remove", entry);
        this.#deleteStored(entry.lastId);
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
            throw new NovaError("nova.registry.no_entry", [
                JSON.stringify(id),
                JSON.stringify(this.key),
            ]);
        }
        return value;
    }

    /**
     * A holder for an id, bound immediately if the entry exists, or when it
     * registers later.
     */
    getDeferred(id: Id): Holder<T> {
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

    keys() {
        return this.#entries.keys();
    }

    entries() {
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
        this.save();
        return id;
    }

    /** All registered ids, for the multiplayer join manifest. */
    manifest(): Id[] {
        return [...this.#entries.keys()];
    }
}
