import { describe, expect, test } from "bun:test";
import { Comp, defineComp, type CompDef } from "../src/ecs/components/Comp";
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
        const holder = reg.holder("test:late");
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
        const climbable = new TagSet(reg, "#test:climbable", ["test:stone", "test:gone"]);
        expect(climbable.has("test:stone")).toBe(true);
        expect(climbable.getAll().map((e) => e.value)).toEqual(["stone"]);
        climbable.clear();
        expect(climbable.getAll()).toEqual([]);
    });
});

describe("component definitions", () => {
    test("defineComp registers a definition that creates comps", () => {
        class Widget extends Comp {
            constructor() {
                super("test:widget");
            }
        }
        const scope = new RegistryRegistry("test");
        const game = {
            components: scope.createBuiltin<CompDef>("component", {
                synced: true,
            }),
        };
        const holder = defineComp(game, "test:widget", {
            require: [],
            create: () => new Widget(),
        });
        expect(holder.get().create()).toBeInstanceOf(Widget);
        expect(game.components.get("test:widget")).toBe(holder.get());
        expect(game.components.key).toBe("test:component" as never);
    });
});
