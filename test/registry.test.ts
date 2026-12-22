import { describe, expect, test } from "bun:test";
import { Comp, defineComp, type CompCtor } from "../src/ecs/components/Comp";
import { InputManager } from "../src/input/InputManager";
import type { InputID } from "../src/input/types/bindingTypes";
import { ORPHAN_NAMESPACE, Registry, TagSet } from "../src/registry";
import { RegistryRegistry } from "../src/registry/RegistryRegistry";

describe("dynamic registry", () => {
    test("register and get", () => {
        const reg = new Registry<string>("test:things");
        const holder = reg.register("test:a", "A");
        expect(holder.get()).toBe("A");
        expect(reg.get("test:a")).toBe("A");
        expect(reg.has("test:a")).toBe(true);
        expect(() => reg.register("test:a", "again")).toThrow();
    });

    test("holder created before registration binds later", () => {
        const reg = new Registry<string>("test:things");
        const holder = reg.getDeferred("test:late");
        expect(holder.isBound()).toBe(false);
        expect(() => holder.get()).toThrow();
        reg.register("test:late", "here");
        expect(holder.isBound()).toBe(true);
        expect(holder.get()).toBe("here");
    });

    test("removal orphans: holder keeps the entry, id no longer resolves", () => {
        const reg = new Registry<string>("test:things");
        const holder = reg.register("test:a", "A");
        expect(reg.remove("test:a")).toBe(true);
        expect(reg.get("test:a")).toBeUndefined();
        expect(holder.get()).toBe("A");
        expect(holder.entry()!.orphaned).toBe(true);
        expect(holder.entry()!.lastId).toBe("test:a");
    });

    test("re-registering an id creates a new entry; old holders keep theirs", () => {
        const reg = new Registry<string>("test:things");
        const old = reg.register("test:a", "old");
        reg.remove("test:a");
        const fresh = reg.register("test:a", "new");
        expect(old.get()).toBe("old");
        expect(fresh.get()).toBe("new");
        expect(reg.get("test:a")).toBe("new");
    });

    test("orphaned entry is reinserted under a gensym id by ensureId", () => {
        const reg = new Registry<string>("test:things");
        const holder = reg.register("test:a", "A");
        reg.remove("test:a");
        const entry = holder.entry()!;
        const id = reg.ensureId(entry);
        expect(id.startsWith(`${ORPHAN_NAMESPACE}:`)).toBe(true);
        expect(entry.orphaned).toBe(false);
        expect(reg.get(id)).toBe("A");
        // Idempotent once reinserted.
        expect(reg.ensureId(entry)).toBe(id);
    });

    test("mods may not register into the orphan namespace", () => {
        const reg = new Registry<string>("test:things");
        expect(() => reg.register(`${ORPHAN_NAMESPACE}:0`, "nope")).toThrow();
        expect(() => reg.register("not-an-id" as never, "nope")).toThrow();
    });

    test("pinned entries refuse removal", () => {
        const reg = new Registry<string>("test:things");
        reg.register("test:core", "core", { pinned: true });
        expect(() => reg.remove("test:core")).toThrow();
        expect(reg.get("test:core")).toBe("core");
    });

    test("defaulted registry falls back", () => {
        const reg = new Registry<string>("test:things", {
            defaultId: "test:air",
        });
        reg.register("test:air", "air");
        expect(reg.get("test:missing")).toBe("air");
    });

    test("register/remove listeners fire", () => {
        const reg = new Registry<string>("test:things");
        const events: string[] = [];
        reg.on("register", (e) => events.push(`+${e.id}`));
        reg.on("remove", (e) => events.push(`-${e.lastId}`));
        reg.register("test:a", "A");
        reg.remove("test:a");
        expect(events).toEqual(["+test:a", "-test:a"]);
    });
});

describe("root registry and tags", () => {
    test("createRegistry registers into the scope's registryRegistry", () => {
        const scope = new RegistryRegistry("test");
        const reg = scope.createRegistry<string>("test:custom");
        expect(scope.get("test:custom")).toBe(reg as never);
        expect(scope.get("test:custom")).toBe(reg as never);
    });

    test("registryRegistry and builtins are namespaced by game id", () => {
        const scope = new RegistryRegistry("aelith");
        expect(scope.key).toBe("aelith:root" as never);
        const components = scope.createBuiltin("component");
        expect(components.key).toBe("aelith:component" as never);
    });

    test("scopes do not share state", () => {
        const a = new RegistryRegistry("a");
        const b = new RegistryRegistry("b");
        a.createRegistry<string>("test:custom").register("test:x", "x");
        expect(b.get("test:custom")).toBeUndefined();
    });

    test("tag set resolves registered members, skips missing", () => {
        const reg = new Registry<string>("test:tiles");
        reg.register("test:stone", "stone");
        const climbable = new TagSet(reg, "#test:climbable", [
            "test:stone",
            "test:gone",
        ]);
        expect(climbable.has("test:stone")).toBe(true);
        expect(climbable.getAll().map((e) => e.value)).toEqual(["stone"]);
        climbable.clear();
        expect(climbable.getAll()).toEqual([]);
    });
});

describe("component constructors", () => {
    test("defineComp registers the constructor itself", () => {
        class Widget extends Comp {
            constructor() {
                super("test:widget");
            }
        }
        const scope = new RegistryRegistry("test");
        const game = {
            components: scope.createBuiltin<CompCtor>("component", {
                synced: true,
            }),
        };
        const holder = defineComp(game, "test:widget", Widget);
        expect(holder.get()).toBe(Widget);
        expect(game.components.get("test:widget")).toBe(Widget);
        expect(game.components.key).toBe("test:component" as never);
    });
});

describe("input binding registries", () => {
    test("bindings register, rebind, and remove through the registries", () => {
        const fakeTarget = {
            addEventListener() {},
            removeEventListener() {},
        };
        (globalThis as any).document = (globalThis as any).window = fakeTarget;
        const scope = new RegistryRegistry("test");
        const input = new InputManager<
            "test:jump" | "mod:dash",
            InputID,
            InputID
        >({ rr: scope } as never, {} as never, { canvas: fakeTarget } as never);
        expect(input.buttons.key).toBe("test:input/button" as never);
        expect(input.sticks.key).toBe("test:input/stick" as never);
        expect(input.pointers.key).toBe("test:input/pointer" as never);
        expect(scope.get("test:input/button")).toBe(input.buttons as never);
        input.bindBtn("test:jump", ["key/space"] as never);
        expect(input.getBtnBinding("test:jump")).toEqual([
            "key/space",
        ] as never);

        // Direct registration, as a mod would do.
        input.buttons.register("mod:dash", ["key/shift"]);
        expect(input.getBtnBinding("mod:dash")).toEqual(["key/shift"]);

        // Rebinding orphans the old entry instead of throwing.
        const old = input.buttons.entry("test:jump")!;
        input.bindBtn("test:jump", ["key/w"]);
        expect(old.orphaned).toBe(true);
        expect(input.getBtnBinding("test:jump")).toEqual(["key/w"]);

        // Removal unbinds.
        input.buttons.remove("mod:dash");
        expect(input.getBtnBinding("mod:dash")).toBeUndefined();
    });
    test("entryList is a snapshot in registration order", () => {
        const reg = new Registry<number>("test:thing" as never);
        reg.register("test:a" as never, 1);
        reg.register("test:b" as never, 2);
        const list = reg.getList();
        expect(list.map((e) => e.value)).toEqual([1, 2]);
        // Same array until something registers or removes: hot loops over
        // it allocate nothing.
        expect(reg.getList()).toBe(list);
        reg.remove("test:a" as never);
        reg.register("test:c" as never, 3);
        // The snapshot being iterated is unchanged by either.
        expect(list.map((e) => e.value)).toEqual([1, 2]);
        expect(reg.getList().map((e) => e.value)).toEqual([2, 3]);
    });
});

describe("persistent registry", () => {
    // fake-indexeddb (test/setup.ts) provides indexedDB.
    const clearStores = () =>
        new Promise<void>((resolve) => {
            const req = indexedDB.deleteDatabase("nova-registries");
            req.onsuccess = req.onerror = req.onblocked = () => resolve();
        });
    const flush = () => new Promise((r) => setTimeout(r, 0));
    const reload = async <T>(key: string) => {
        const reg = new Registry<T>(key as never, { persistent: true });
        await reg.loaded;
        return reg;
    };

    test("entries survive a reload; removal persists too", async () => {
        await clearStores();
        const reg = await reload<{ enabled: boolean }>("test:mods");
        reg.register("beepbox:mod" as never, { enabled: true });
        await flush();
        expect((await reload("test:mods")).get("beepbox:mod" as never)).toEqual(
            { enabled: true },
        );
        reg.remove("beepbox:mod" as never);
        await flush();
        expect((await reload("test:mods")).size).toBe(0);
    });

    test("in-place mutation persists only after save()", async () => {
        await clearStores();
        const reg = await reload<{ enabled: boolean }>("test:mods");
        reg.register("beepbox:mod" as never, { enabled: true });
        await flush();
        reg.get("beepbox:mod" as never)!.enabled = false;
        expect(
            (await reload<{ enabled: boolean }>("test:mods")).get(
                "beepbox:mod" as never,
            )!.enabled,
        ).toBe(true);
        reg.save();
        await flush();
        expect(
            (await reload<{ enabled: boolean }>("test:mods")).get(
                "beepbox:mod" as never,
            )!.enabled,
        ).toBe(false);
    });

    test("one bad stored entry does not truncate the rest", async () => {
        await clearStores();
        const { sloink } = await import("sloink");
        await new Promise<void>((resolve) => {
            const req = indexedDB.open("nova-registries", 2);
            req.onupgradeneeded = () => req.result.createObjectStore("entries");
            req.onsuccess = () => {
                const store = req.result
                    .transaction("entries", "readwrite")
                    .objectStore("entries");
                store.put(sloink(1), "test:vals\naelith:good");
                store.put(sloink(2), "test:vals\nBAD ID");
                store.put(sloink(3), "test:vals\naelith:later");
                req.result.close();
                resolve();
            };
        });
        const reg = await reload<number>("test:vals");
        expect([...reg.keys()]).toEqual(["aelith:good", "aelith:later"]);
        // Loading alone must not rewrite storage: bad entry still there.
        const keys = await new Promise<string[]>((resolve) => {
            const req = indexedDB.open("nova-registries", 2);
            req.onsuccess = () => {
                const getKeys = req.result
                    .transaction("entries")
                    .objectStore("entries")
                    .getAllKeys();
                getKeys.onsuccess = () => {
                    req.result.close();
                    resolve(getKeys.result as string[]);
                };
            };
        });
        expect(keys).toContain("test:vals\nBAD ID");
    });

    test("non-serializable values are rejected at register time", async () => {
        await clearStores();
        const reg = await reload<unknown>("test:cfg");
        reg.register("aelith:good" as never, 42);
        // Circular values sloink fine; functions do not.
        const circular: any = {};
        circular.self = circular;
        reg.register("aelith:circ" as never, circular);
        expect(() => reg.register("aelith:bad" as never, () => {})).toThrow();
        await flush();
        expect([...(await reload("test:cfg")).keys()].sort()).toEqual([
            "aelith:circ",
            "aelith:good",
        ]);
    });

    test("ensureId reinsertion persists and reloads", async () => {
        await clearStores();
        const reg = await reload<number>("test:orphans");
        const holder = reg.register("aelith:x" as never, 1);
        reg.remove("aelith:x" as never);
        const id = reg.ensureId(holder.entry()!);
        await flush();
        expect((await reload<number>("test:orphans")).get(id as never)).toBe(1);
    });

    test("two persistent registries coexist in one database", async () => {
        await clearStores();
        // Nova's constructor shape: configValues first, then mods.
        const values = await reload<number>("test:config/values");
        const mods = await reload<{ enabled: boolean }>("test:mods");
        values.register("test:vol" as never, 5);
        mods.register("beepbox:mod" as never, { enabled: true });
        await flush();
        expect(
            (await reload<number>("test:config/values")).get(
                "test:vol" as never,
            ),
        ).toBe(5);
        expect(
            (await reload<{ enabled: boolean }>("test:mods")).get(
                "beepbox:mod" as never,
            ),
        ).toEqual({ enabled: true });
    });

    test("version 1 per-registry stores migrate on open", async () => {
        await clearStores();
        const { sloink } = await import("sloink");
        await new Promise<void>((resolve) => {
            const req = indexedDB.open("nova-registries", 1);
            req.onupgradeneeded = () =>
                req.result.createObjectStore("test:vals");
            req.onsuccess = () => {
                const tx = req.result.transaction("test:vals", "readwrite");
                tx.objectStore("test:vals").put(sloink(7), "aelith:x");
                tx.oncomplete = () => {
                    req.result.close();
                    resolve();
                };
            };
        });
        const reg = await reload<number>("test:vals");
        expect(reg.get("aelith:x" as never)).toBe(7);
    });
});
