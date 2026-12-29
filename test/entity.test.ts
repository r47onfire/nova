import { expect, test } from "bun:test";
import {
    deg2rad,
    Degrees,
    Mat23,
    Mat23_copyFrom,
    rad2deg,
    Radians,
    Vec2,
} from "@r47onfire/game-math";
import Nova from "../src";
import { Screen } from "../src/app/Screen";
import { boxBody } from "../src/ecs/components/BodyComp";
import { Comp } from "../src/ecs/components/Comp";
import { script } from "../src/ecs/components/script";
import { sprite } from "../src/ecs/components/SpriteComp";
import {
    GameObjVersionManager,
    TRANSFORM_VERSION_MANAGER_SYMBOL,
} from "../src/ecs/entity/VersionManager";
import { PhysicsSystem } from "../src/ecs/systems/PhysicsSystem";
import { physicsPlugin } from "../src/ecs/systems/physicsPlugin";

const makeGame = (plugins: any[] = []) => {
    const handlers = new Map<string, ((arg: any) => void)[]>();
    const game: any = {
        gameId: "nova",
        plugins,
        loadedPlugins: new Set(plugins.map((p) => p.id)),
        screens: [] as Screen[],
        on(name: string, fn: (arg: any) => void) {
            const list = handlers.get(name) ?? [];
            list.push(fn);
            handlers.set(name, list);
        },
        emit(name: string, arg?: any) {
            for (const fn of handlers.get(name) ?? []) fn(arg);
        },
        decoders: {},
        registerDecoder(target: string, name: string, decoder: any) {
            (this.decoders[target] ??= {})[name] = decoder;
        },
        [TRANSFORM_VERSION_MANAGER_SYMBOL]: new GameObjVersionManager(),
        fatalError(e: any) {
            throw e instanceof Error ? e : new Error(String(e));
        },
    };
    const screen = new Screen(game as Nova);
    game.screens.push(screen);
    game.screen = screen;
    return { game, screen };
};

const physicsOf = (screen: Screen) =>
    screen.systems.get("nova:physics") as PhysicsSystem;

class ProbeComp extends Comp {
    marker = "probe-field";
    constructor(
        private seen: any[],
        id = "test:probe",
    ) {
        super(id as any);
    }
    override cleanup(this: any) {
        this.seen.push(this.marker);
    }
}

class ThrowComp extends Comp {
    boomField = 1;
    constructor(id = "test:throw") {
        super(id as any);
    }
    override init(): void {
        throw new Error("init boom");
    }
}

/** Minimal renderer stub: transform stack only, for drawTree tests. */
class StubRenderer {
    transform = new Mat23();
    #stack: Mat23[] = [];
    pushTransform() {
        this.#stack.push(Mat23_copyFrom(new Mat23(), this.transform));
    }
    popTransform() {
        this.transform = this.#stack.pop()!;
    }
    pushMatrix(m: Mat23) {
        this.pushTransform();
        Mat23_copyFrom(this.transform, m);
    }
    drawStenciled(_s: any, a: () => void, b: () => void) {
        a();
        b();
    }
}

test("entity tree, type/tag query, lifecycle", () => {
    const { screen } = makeGame();
    screen.defineTag("#game:enemy", ["game:enemy", "game:boss"]);
    screen.defineTag("#game:hostile", [], ["#game:enemy"]);
    const parent = screen.spawn([], "game:parent");
    parent.pos = new Vec2(100, 50);
    const child = parent.add([sprite("test:bean" as any)], "game:enemy");
    child.pos = new Vec2(10, 0);
    expect(child.entityType).toBe("game:enemy");
    expect(screen.spawn([]).entityType).toBe("nova:entity");
    expect(screen.get("#game:enemy")).toEqual([child]);
    expect(screen.get("#game:hostile")).toEqual([child]);
    expect(screen.get("game:enemy")).toEqual([child]);
    expect(screen.getByComp("nova:sprite")).toEqual([child]);
    expect(child.screen).toBe(screen);
    expect(child.is("#game:hostile")).toBe(true);
    expect(child.is("game:enemy")).toBe(true);
    expect(child.is("game:boss")).toBe(false);
    let updates = 0;
    (child as any).use(script(() => updates++));
    screen.root.update(1 / 60);
    expect(updates).toBe(1);
    child.destroy();
    child.destroy(); // idempotent
    expect(screen.get("#game:enemy")).toEqual([]);
    expect(child.exists()).toBe(false);
});

test("tags are registry-wins: redefining a tag changes is() live", () => {
    const { screen } = makeGame();
    const slime = screen.spawn([], "game:slime");
    expect(slime.is("#game:enemy")).toBe(false); // unknown tag
    screen.defineTag("#game:enemy", ["game:slime"]);
    expect(slime.is("#game:enemy")).toBe(true);
    expect(screen.get("#game:enemy")).toEqual([slime]);
    screen.defineTag("#game:enemy", []);
    expect(slime.is("#game:enemy")).toBe(false);
    // Cyclic includes terminate.
    screen.defineTag("#game:a", [], ["#game:b"]);
    screen.defineTag("#game:b", [], ["#game:a", "#game:a"]);
    expect(slime.is("#game:a")).toBe(false);
    screen.defineTag("#game:b", ["game:slime"], ["#game:a"]);
    expect(slime.is("#game:a")).toBe(true);
});

test("cleanup sees its own fields; body actually removed on unuse/destroy", () => {
    const { screen } = makeGame([physicsPlugin()]);
    const seen: any[] = [];
    const e = screen.spawn([boxBody(20, 20), new ProbeComp(seen)]);
    const body = (e as any).body;
    expect(body).toBeDefined();
    expect(physicsOf(screen).bodyCount).toBe(1);
    e.unuse("test:probe" as any);
    expect(seen).toEqual(["probe-field"]);
    expect((e as any).marker).toBeUndefined();
    e.unuse("nova:body");
    expect(physicsOf(screen).bodyCount).toBe(0);
    expect((e as any).body).toBeUndefined();
    const y = body.pos.y;
    physicsOf(screen).beforeFixedTick(1 / 60);
    expect(body.pos.y).toBe(y); // no longer integrated

    const e2 = screen.spawn([boxBody(20, 20)]);
    const body2 = (e2 as any).body;
    expect(physicsOf(screen).bodyCount).toBe(1);
    e2.destroy();
    expect(physicsOf(screen).bodyCount).toBe(0);
    const y2 = body2.pos.y;
    physicsOf(screen).beforeFixedTick(1 / 60);
    expect(body2.pos.y).toBe(y2);
});

test("transform: root transform, then entity move, draws correctly", () => {
    const { screen } = makeGame();
    const drawn: [number, number][] = [];
    class DrawProbe extends Comp {
        constructor() {
            super("test:drawprobe" as any);
        }
        override draw(this: any, renderer: any) {
            drawn.push([renderer.transform.e, renderer.transform.f]);
        }
    }
    screen.root.pos = new Vec2(100, 50);
    const e = screen.spawn([new DrawProbe()]);
    e.pos = new Vec2(10, 0);
    const r = new StubRenderer();
    screen.root.drawTree(r as any);
    expect(drawn.at(-1)).toEqual([110, 50]);
    e.pos = new Vec2(20, 5);
    screen.root.drawTree(r as any);
    expect(drawn.at(-1)).toEqual([120, 55]);
    screen.root.pos = new Vec2(0, 0);
    screen.root.drawTree(r as any);
    expect(drawn.at(-1)).toEqual([20, 5]);
    // No move: cached matrix still correct.
    screen.root.drawTree(r as any);
    expect(drawn.at(-1)).toEqual([20, 5]);
    // Child added after a draw, under a moved root, inherits the transform.
    screen.root.pos = new Vec2(100, 50);
    screen.root.drawTree(r as any);
    const late = screen.spawn([new DrawProbe()]);
    late.pos = new Vec2(1, 2);
    drawn.length = 0;
    screen.root.drawTree(r as any);
    expect(drawn).toContainEqual([101, 52]);
});

test("failed spawn/use rolls back, no zombies", () => {
    const { screen } = makeGame([physicsPlugin()]);
    let destroyed = 0;
    expect(() =>
        screen.spawn([
            boxBody(20, 20),
            script(
                () => {},
                () => destroyed++,
            ),
            new ThrowComp(),
        ]),
    ).toThrow("init boom");
    expect(screen.root.children.length).toBe(0);
    expect(screen.getByComp("nova:body")).toEqual([]);
    expect(physicsOf(screen).bodyCount).toBe(0);
    expect(destroyed).toBe(1); // comps added before the failure were cleaned up

    const e = screen.spawn([]);
    expect(() => e.use(new ThrowComp())).toThrow("init boom");
    expect(e.has("test:throw" as any)).toBe(false);
    expect((e as any).boomField).toBeUndefined();
    expect(e.exists()).toBe(true);
    screen.root.update(1 / 60); // still usable

    // Duplicate property: preflighted, existing comp untouched.
    const seen: any[] = [];
    (e as any).use(new ProbeComp(seen));
    expect(() => e.use(new ProbeComp([], "test:probe2"))).toThrow();
    expect(e.has("test:probe2" as any)).toBe(false);
    expect((e as any).marker).toBe("probe-field");

    // Handler registered in a failing init is unsubscribed.
    let calls = 0;
    class SubThrow extends Comp {
        constructor() {
            super("test:subthrow" as any);
        }
        override init(this: any) {
            this.on("update", () => calls++);
            throw new Error("sub boom");
        }
    }
    expect(() => e.use(new SubThrow())).toThrow("sub boom");
    screen.root.update(1 / 60);
    expect(calls).toBe(0);
});

test("failed replacement leaves no zombie (old comp is gone, documented)", () => {
    const { screen } = makeGame();
    const e = screen.spawn([new ProbeComp([])]);
    expect(() => e.use(new ThrowComp("test:probe"))).toThrow("init boom");
    expect(e.has("test:probe" as any)).toBe(false);
    expect((e as any).marker).toBeUndefined();
    expect(e.exists()).toBe(true);
});

test("physics plugin auto-installs per screen; late plug installs too", () => {
    const { game, screen } = makeGame([physicsPlugin()]);
    expect(physicsOf(screen)).toBeInstanceOf(PhysicsSystem);
    const e = screen.spawn([boxBody(20, 20)]);
    for (let i = 0; i < 60; i++) physicsOf(screen).beforeFixedTick(1 / 60);
    expect(e.pos.y).toBeGreaterThan(100); // synced with no manual update

    // A second screen gets its own physics without manual plug.
    const screen2 = new Screen(game as Nova);
    expect(physicsOf(screen2)).toBeInstanceOf(PhysicsSystem);
    expect(physicsOf(screen2)).not.toBe(physicsOf(screen));

    // Late plug: existing screens gain physics, re-plug is a no-op.
    const late = makeGame();
    expect(late.screen.systems.get("nova:physics")).toBeUndefined();
    expect(() => late.screen.spawn([boxBody(20, 20)])).toThrow();
    expect(late.screen.root.children.length).toBe(0); // no zombie
    Nova.prototype.plug.call(late.game, physicsPlugin());
    const installed = physicsOf(late.screen);
    expect(installed).toBeInstanceOf(PhysicsSystem);
    const e2 = late.screen.spawn([boxBody(20, 20)]);
    expect((e2 as any).body).toBeDefined();
    Nova.prototype.plug.call(late.game, physicsPlugin());
    expect(physicsOf(late.screen)).toBe(installed);
});

test("body pos/angle sync both ways, teleport works, cleanup restores", () => {
    const { screen } = makeGame([physicsPlugin()]);
    const e = screen.spawn([boxBody(20, 20)]);
    const body = e.body!;
    e.pos = new Vec2(500, 300);
    expect(body.pos.x).toBe(500);
    expect(body.pos.y).toBe(300);
    e.pos.x = 600;
    expect(body.pos.x).toBe(600);
    body.pos = new Vec2(10, 20);
    expect(e.pos.x).toBe(10);
    expect(e.pos.y).toBe(20);
    body.pos.y = 25;
    expect(e.pos.y).toBe(25);
    e.angle = 1.2 as Degrees;
    expect(body.theta).toBe(deg2rad(1.2 as Degrees));
    body.theta = 0.5 as Radians;
    expect(e.angle).toBe(rad2deg(0.5 as Radians));
    body.setTransform(new Vec2(7, 8), 0.25 as Radians);
    expect(e.pos.x).toBe(7);
    expect(e.angle).toBe(rad2deg(0.25 as Radians));

    e.unuse("nova:body");
    // Accessors restored: no own pos/angle on entity, plain fields on body.
    expect(Object.getOwnPropertyDescriptor(e, "pos")).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(e, "angle")).toBeUndefined();
    expect(e.pos.x).toBe(7);
    expect(e.angle).toBe(rad2deg(0.25 as Radians));
    expect(body.pos.x).toBe(7);
    expect(body.theta).toBe(0.25 as Radians);
    e.pos = new Vec2(99, 99);
    expect(body.pos.x).toBe(7); // detached
});

test("replacing the physics system moves bodies to the new world", () => {
    const { screen } = makeGame([physicsPlugin()]);
    const e = screen.spawn([boxBody(20, 20)]);
    const oldSystem = physicsOf(screen);
    const oldBody = (e as any).body;
    const newSystem = new PhysicsSystem();
    screen.system("nova:physics", newSystem);
    expect(oldSystem.bodyCount).toBe(0);
    expect(newSystem.bodyCount).toBe(1);
    expect((e as any).body).not.toBe(oldBody);
    for (let i = 0; i < 60; i++) newSystem.beforeFixedTick(1 / 60);
    expect(e.pos.y).toBeGreaterThan(100);
    e.destroy();
    expect(newSystem.bodyCount).toBe(0);
});

test("script() returns a plain Comp, no wrapper fields on the entity", () => {
    const { screen } = makeGame();
    let updates = 0;
    let destroyed = 0;
    const comp = script(
        () => updates++,
        () => destroyed++,
    );
    expect(comp).toBeInstanceOf(Comp);
    expect(comp.id).toBe("nova:script");
    expect(comp.constructor.name).not.toBe("ScriptComp");
    const e = screen.spawn([comp]);
    expect((e as any).onUpdate).toBeUndefined();
    screen.root.update(1 / 60);
    expect(updates).toBe(1);
    e.destroy();
    expect(destroyed).toBe(1);
    // Registered factory makes the same plain comp by id.
    const factory = screen.components.get("nova:script") as any;
    const made = factory(() => {});
    expect(made).toBeInstanceOf(Comp);
    expect(made.id).toBe("nova:script");
});

test("backolon script spawns entity with script hook", async () => {
    const { screen } = makeGame();
    const vm = screen.scripting;
    const mod = vm.anonymousModule();
    await vm.evalText(
        mod,
        new URL("test:main"),
        `
let [\`define_tag:, \`spawn:, \`sprite:, \`script:, \`vec2:] = import "nova:game"
define_tag "#game:enemy", ["game:enemy"], []
let e = spawn [sprite("test:bean"), script(fn(obj, dt) obj.pos = vec2(obj.pos.x + 60 * dt, obj.pos.y) end)], "game:enemy"
e.pos = vec2 10, 20
`,
    );
    const enemies = screen.get("#game:enemy");
    expect(enemies.length).toBe(1);
    const e = enemies[0]!;
    expect(e.has("nova:sprite")).toBe(true);
    expect(e.pos.x).toBe(10);
    screen.root.update(1 / 60);
    expect(e.pos.x).toBeCloseTo(11, 5);
    expect(e.pos.y).toBe(20);
});

test("backolon comp by registry id, unknown id errors", async () => {
    const { screen } = makeGame();
    const vm = screen.scripting;
    const mod = vm.anonymousModule();
    await vm.evalText(
        mod,
        new URL("test:comp"),
        `
let nova = import "nova:game"
nova.spawn([nova.comp("nova:sprite", ["test:bean"])], "game:bean")
`,
    );
    expect(screen.getByComp("nova:sprite").length).toBe(1);
    await expect(
        vm.evalText(
            vm.anonymousModule(),
            new URL("test:bad"),
            `let nova = import "nova:game"\nnova.comp("nova:nope", [])`,
        ),
    ).rejects.toThrow();
});

test("body added after moving starts there; re-adding body works", () => {
    const { screen } = makeGame([physicsPlugin()]);
    const e = screen.spawn([]);
    e.pos = new Vec2(40, 30);
    e.angle = 20 as Degrees;
    (e as any).use(boxBody(20, 20));
    expect((e as any).body.pos.x).toBe(40);
    expect((e as any).body.theta).toBe(deg2rad(20 as Degrees));
    e.unuse("nova:body");
    (e as any).use(boxBody(20, 20));
    expect(physicsOf(screen).bodyCount).toBe(1);
    expect((e as any).body.pos.x).toBe(40);
    e.destroy();
    expect(physicsOf(screen).bodyCount).toBe(0);
});
