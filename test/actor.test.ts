// import { expect, test } from "bun:test";
// import { Degrees, Vec2 } from "@r47onfire/game-math";
// import Nova from "../src";
// import { Screen } from "../src/app/Screen";
// import { boxBody, BodyComp } from "../src/ecs/components/BodyComp";
// import { sprite, SpriteComp } from "../src/ecs/components/SpriteComp";
// import { Actor } from "../src/ecs/entity/Actor";
// import { Bone } from "../src/ecs/entity/Bone";
// import { GameObj } from "../src/ecs/entity/GameObjType";
// import {
//     GameObjVersionManager,
//     TRANSFORM_VERSION_MANAGER_SYMBOL,
// } from "../src/ecs/entity/VersionManager";
// import { physicsPlugin } from "../src/ecs/systems/physicsPlugin";

// // Type-level: add/spawn surface comp fields via the union, not the tuple.
// type AssertEqual<A, B> =
//     (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
//         ? true
//         : false;
// declare const typeScreen: Screen;
// function _typeProbe() {
//     const typed = typeScreen.spawn([sprite("test:x"), boxBody(10, 10)]);
//     const eq: AssertEqual<typeof typed, GameObj<SpriteComp | BodyComp>> = true;
//     const fields: [SpriteComp["sprite"], BodyComp["body"]] = [
//         typed.sprite,
//         typed.body,
//     ];
//     const child = typed.add([sprite("test:y")]);
//     const childEq: AssertEqual<typeof child, GameObj<SpriteComp>> = true;
//     return [eq, fields, childEq];
// }
// void _typeProbe;

// const makeGame = (plugins: any[] = []) => {
//     const handlers = new Map<string, ((arg: any) => void)[]>();
//     const game: any = {
//         gameId: "nova",
//         plugins,
//         loadedPlugins: new Set(plugins.map((p) => p.id)),
//         screens: [] as Screen[],
//         on(name: string, fn: (arg: any) => void) {
//             const list = handlers.get(name) ?? [];
//             list.push(fn);
//             handlers.set(name, list);
//         },
//         emit(name: string, arg?: any) {
//             for (const fn of handlers.get(name) ?? []) fn(arg);
//         },
//         decoders: {},
//         registerDecoder(target: string, name: string, decoder: any) {
//             (this.decoders[target] ??= {})[name] = decoder;
//         },
//         [TRANSFORM_VERSION_MANAGER_SYMBOL]: new GameObjVersionManager(),
//         fatalError(e: any) {
//             throw e instanceof Error ? e : new Error(String(e));
//         },
//     };
//     const screen = new Screen(game as Nova);
//     game.screens.push(screen);
//     game.screen = screen;
//     return { game, screen };
// };

// test("spawn/add make Bones; Actor only under root", () => {
//     const { screen } = makeGame();
//     const e = screen.spawn([]);
//     expect(e).toBeInstanceOf(Bone);
//     expect(e).not.toBeInstanceOf(Actor);
//     const child = e.add([]);
//     expect(child).toBeInstanceOf(Bone);
//     const actor = screen.actor([]);
//     expect(actor).toBeInstanceOf(Actor);
//     expect(actor.parent).toBe(screen.root as any);
//     expect(() => {
//         actor.parent = e as any;
//     }).toThrow(/direct child of the scene root/);
//     expect(actor.parent).toBe(screen.root as any); // unchanged
//     actor.destroy(); // null parent still allowed
//     expect(actor.id).toBeNull();
// });

// test("actor model: skeleton, animation interpolation, state machine", () => {
//     const { screen } = makeGame();
//     const actor = screen.actor([], "game:hero", {
//         bones: {
//             torso: { pos: new Vec2(0, 0) },
//             arm: { parent: "torso", pos: new Vec2(10, 0) },
//         },
//         animations: {
//             wave: {
//                 duration: 1,
//                 tracks: {
//                     arm: [
//                         { time: 0, angle: 0 as Degrees },
//                         { time: 1, angle: 90 as Degrees },
//                     ],
//                 },
//             },
//             idle: { duration: 1, loop: true, tracks: {} },
//         },
//         states: {
//             idle: { animation: "idle" },
//             waving: { animation: "wave" },
//         },
//         initialState: "idle",
//     });
//     expect(actor.bones.get("arm")!.parent).toBe(
//         actor.bones.get("torso") as any,
//     );
//     expect(actor.currentState).toBe("idle");
//     actor.setState("waving");
//     expect(actor.currentAnimation).toBe("wave");
//     actor.update(0.5);
//     expect(actor.bones.get("arm")!.angle).toBeCloseTo(45);
//     actor.update(0.5);
//     expect(actor.bones.get("arm")!.angle).toBeCloseTo(90);
//     expect(() => actor.play("nope")).toThrow(/unknown animation/);
//     expect(() => actor.setState("nope")).toThrow(/unknown actor state/);
// });

// test("backolon actor() model script builds skeleton and states", async () => {
//     const { screen } = makeGame([physicsPlugin()]);
//     const vm = screen.scripting;
//     await vm.evalText(
//         vm.anonymousModule(),
//         new URL("test:actor"),
//         `
// let nova = import "nova:game"
// let hero = nova.actor(fn(actor, api)
//     api.bone("torso", (), [], nova.vec2(100, 100))
//     api.bone("arm", "torso", [nova.sprite("test:bean")], nova.vec2(10, 0))
//     api.animation("wave", [duration: 1, tracks: [arm: [
//         [time: 0, angle: 0], [time: 1, angle: 90] ]]])
//     api.state("waving", [animation: "wave"])
//     actor.set_state("waving")
// end, "game:hero")
// `,
//     );
//     const actors = screen.root.children.filter((c) => c instanceof Actor);
//     expect(actors.length).toBe(1);
//     const actor = actors[0] as Actor;
//     expect(actor.entityType).toBe("game:hero" as any);
//     expect(actor.bones.has("arm")).toBe(true);
//     expect(actor.currentState).toBe("waving");
//     actor.update(0.5);
//     expect(actor.bones.get("arm")!.angle).toBeCloseTo(45);
// });
