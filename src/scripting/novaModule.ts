import {
    Builtin,
    moduleHelper,
    oneArg,
    restArgs,
    twoArgs,
} from "@r47onfire/backolon";
import { Degrees, Vec2 } from "@r47onfire/game-math";
import type { Screen, ScriptingVM } from "../app/Screen";
import { boxBody } from "../ecs/components/BodyComp";
import { Comp, CompID } from "../ecs/components/Comp";
import { script } from "../ecs/components/script";
import { sprite } from "../ecs/components/SpriteComp";
import { Actor } from "../ecs/entity/Actor";
import { EntityTypeID } from "../ecs/entity/GameObj";
import { GameObj } from "../ecs/entity/GameObjType";
import { NovaError } from "../errors";
import { TagId } from "../registry/Id";

/**
 * The `nova:game` Backolon module: spawn/query entities on the current screen,
 * make components by registry id, attach script update hooks. Registered per
 * ScriptingVM; functions act on game.screen at call time.
 *
 * Entities carry a type id, not tags; tag membership lives in the screen's
 * entity-tag registry. Backolon example: let nova = import "nova:game"
 * nova.define_tag("#game:enemy", ["game:enemy", "game:boss"], []) let e =
 * nova.spawn([nova.sprite("test:bean")], "game:enemy") e.pos = nova.vec2(100, 50)
 * let enemies = nova.get("#game:enemy")
 */
/**
 * Plain-object handle for an entity in Backolon. GameObj itself cannot cross:
 * EventDispatcher.next() makes it look like a generator to Builtin.
 */
export const entityHandle = (obj: GameObj) => ({
    obj,
    get pos() {
        return obj.pos;
    },
    set pos(p: Vec2) {
        obj.pos = p;
    },
    get angle() {
        return obj.angle;
    },
    set angle(a: Degrees) {
        obj.angle = a;
    },
    get id() {
        return obj.id;
    },
    get entity_type() {
        return obj.entityType;
    },
    use: (comp: Comp) => obj.use(comp),
    unuse: (id: CompID) => obj.unuse(id),
    has: (id: CompID) => obj.has(id),
    is: (t: TagId | EntityTypeID) => obj.is(t),
    destroy: () => obj.destroy(),
    add: (comps: Comp[] = [], entityType?: EntityTypeID) =>
        entityHandle(obj.add(comps ?? [], entityType)),
    // Actor-only (undefined on plain Bones): model/animation/state.
    // play: obj instanceof Actor ? (name: string) => obj.play(name) : undefined,
    // set_state:
    //     obj instanceof Actor ? (name: string) => obj.setState(name) : undefined,
    bone:
        obj instanceof Actor
            ? (name: string) => {
                  const b = obj.bones.get(name);
                  return b ? entityHandle(b as unknown as GameObj) : undefined;
              }
            : undefined,
});

export const registerNovaModule = (vm: ScriptingVM) => {
    const screen = (): Screen => vm.game.screen;
    const makeComp = (id: string, args: any[]): Comp => {
        const factory = screen().components.get(id as CompID);
        if (!factory) throw new NovaError("nova.api.unknown_component", [id]);
        // Registry values are constructors or plain factory functions
        // (script); classes have a prototype, arrow factories do not.
        return (factory as any).prototype
            ? new (factory as any)(...args)
            : (factory as any)(...args);
    };
    moduleHelper(vm, "nova:game", {
        vec2: new Builtin(
            (_ctx, x: any, y: any) => new Vec2(x, y),
            twoArgs("x", "y"),
            "Make a Vec2.",
        ),
        define_tag: new Builtin(
            (_ctx, args: any[]) =>
                screen().defineTag(args[0], args[1] ?? [], args[2] ?? []),
            restArgs("args"),
            'Define/redefine an entity tag: define_tag("#game:enemy", ["game:enemy"], []).',
        ),
        spawn: new Builtin(
            (_ctx, comps: any, entityType?: any) =>
                entityHandle(screen().spawn(comps ?? [], entityType)),
            twoArgs("comps", "entity_type"),
            "Spawn an entity under the current screen root, with a type id.",
        ),
        // actor: new Builtin(
        //     (_ctx, modelFn: any, entityType?: any) => {
        //         // Model script builds skeleton/animations/states through
        //         // the declarative builder API; it runs synchronously here.
        //         const obj = screen().actor([], entityType, (actor, api) => {
        //             vm.call(
        //                 modelFn,
        //                 undefined,
        //                 [
        //                     entityHandle(actor as unknown as GameObj),
        //                     {
        //                         bone: (
        //                             name: string,
        //                             parent?: string,
        //                             comps: Comp[] = [],
        //                             pos?: Vec2,
        //                         ) =>
        //                             entityHandle(
        //                                 api.bone(
        //                                     name,
        //                                     parent ?? undefined,
        //                                     comps ?? [],
        //                                     pos ?? undefined,
        //                                 ) as unknown as GameObj,
        //                             ),
        //                         animation: (name: string, anim: any) =>
        //                             api.animation(name, anim),
        //                         state: (name: string, def: any) =>
        //                             api.state(name, {
        //                                 animation: def?.animation,
        //                                 onEnter: def?.on_enter
        //                                     ? () =>
        //                                           vm.call(
        //                                               def.on_enter,
        //                                               undefined,
        //                                               [],
        //                                               vm.builtins,
        //                                           )
        //                                     : undefined,
        //                             }),
        //                         on: (event: string, fn: any) =>
        //                             api.on(event, (arg: any) =>
        //                                 vm.call(
        //                                     fn,
        //                                     undefined,
        //                                     [arg],
        //                                     vm.builtins,
        //                                 ),
        //                             ),
        //                     },
        //                 ],
        //                 vm.builtins,
        //             );
        //         });
        //         return entityHandle(obj as unknown as GameObj);
        //     },
        //     twoArgs("model", "entity_type"),
        //     "Spawn an Actor under root; model(actor, api) builds bones/animations/states.",
        // ),
        comp: new Builtin(
            (_ctx, id: any, args: any) => makeComp(id, args ?? []),
            twoArgs("id", "args"),
            'Make a component by registry id, e.g. comp("nova:sprite", ["test:bean"]).',
        ),
        sprite: new Builtin(
            (_ctx, id: any) => sprite(id),
            oneArg("id"),
            "Sprite component.",
        ),
        box_body: new Builtin(
            (_ctx, w: any, h: any) => boxBody(w, h),
            twoArgs("width", "height"),
            "Box rigid-body component (needs physics plugin).",
        ),
        script: new Builtin(
            (_ctx, fn: any) =>
                script((obj: GameObj, dt: number) => {
                    vm.call(fn, obj, [entityHandle(obj), dt], vm.builtins);
                }),
            oneArg("fn"),
            "Component calling fn(entity, dt) every frame.",
        ),
        get: new Builtin(
            (_ctx, tagOrType: any) => screen().get(tagOrType).map(entityHandle),
            oneArg("tag_or_type"),
            'All entities matching a type id or "#tag".',
        ),
        get_by_comp: new Builtin(
            (_ctx, id: any) => screen().getByComp(id).map(entityHandle),
            oneArg("id"),
            "All entities with a component id.",
        ),
        on: new Builtin(
            (_ctx, event: any, fn: any) =>
                screen().on(event as any, (arg: any) =>
                    vm.call(fn, undefined, [arg], vm.builtins),
                ),
            twoArgs("event", "fn"),
            "Subscribe to a screen event. Entity events arrive as [arg, entity].",
        ),
        root: new Builtin(
            () => entityHandle(screen().root),
            restArgs("args"),
            "Current screen root entity.",
        ),
    });
};
