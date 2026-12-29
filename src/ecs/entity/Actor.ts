import { Degrees, Vec2 } from "@r47onfire/game-math";
import type Nova from "../..";
import { Comp } from "../components/Comp";
import { Bone } from "./Bone";
import { EntityTypeID } from "./GameObj";
import { GameObj } from "./GameObjType";

// /** A state-machine state: plays an animation, hooks on enter. */
// export interface ActorState {
//     animation?: string;
//     onEnter?: (actor: Actor) => void;
// }
// /**
//  * Declarative model definition. In Backolon this is just a script calling the
//  * builder API (see nova:game actor()); in TS it can be a plain object or a
//  * builder function. Bones are named children; animations keyframe them; states
//  * pick animations.
//  */
// export interface ActorModel {
//     bones?: Record<
//         string,
//         { parent?: string; comps?: Comp[]; pos?: Vec2; angle?: Degrees }
//     >;
//     animations?: Record<string, Animation>;
//     states?: Record<string, ActorState>;
//     initialState?: string;
// }
// /** Builder handed to model functions (TS or Backolon via nova:game). */
// export interface ActorBuilder {
//     bone(name: string, parent?: string, comps?: Comp[], pos?: Vec2): Bone;
//     animation(name: string, anim: Animation): void;
//     state(name: string, def: ActorState): void;
//     on(event: string, fn: (arg: any) => void): void;
// }

/**
 * An entity with a model: a skeleton of named Bones, named animations
 * keyframing them, and a small state machine over the animations. Actors may
 * only be direct children of the scene root (enforced in the parent setter) --
 * that is also what physics wants (world-space bodies under an untransformed
 * parent). The model is normally a Backolon script using the declarative
 * builder API; TS can pass an ActorModel object or builder fn.
 */
export class Actor extends Bone {
    readonly bones = new Map<string, Bone>();
    // readonly animations = new Map<string, Animation>();
    // readonly states = new Map<string, ActorState>();
    // #rest = new Map<string, { pos: Vec2; angle: Degrees; scale: Vec2 }>();
    // #currentAnimation: string | undefined;
    // #animTime = 0;
    // #currentState: string | undefined;
    constructor(
        game: Nova,
        parent: GameObj,
        id: number,
        comps: Comp[] = [],
        entityType: EntityTypeID = "nova:actor",
        model?: unknown,
    ) {
        super(game, parent, id, comps, entityType, true);
        if (model) this.loadModel(model);
    }
    // get currentAnimation() {
    //     return this.#currentAnimation;
    // }
    // get currentState() {
    //     return this.#currentState;
    // }
    // /** Builder API shared by TS model functions and Backolon scripts. */
    // builder(): ActorBuilder {
    //     return {
    //         bone: (name, parent, comps = [], pos) => {
    //             const parentObj = parent
    //                 ? this.bones.get(parent)
    //                 : (this as unknown as GameObj);
    //             if (!parentObj)
    //                 this.GAME.fatalError(`unknown parent bone ${parent}`);
    //             const bone = parentObj.add(comps) as unknown as Bone;
    //             bone.name = name;
    //             if (pos) bone.pos = pos;
    //             this.bones.set(name, bone);
    //             this.#rest.set(name, {
    //                 pos: new Vec2(bone.pos.x, bone.pos.y),
    //                 angle: bone.angle,
    //                 scale: new Vec2(bone.scale.x, bone.scale.y),
    //             });
    //             return bone;
    //         },
    //         animation: (name, anim) => {
    //             // TODO: animations.
    //         },
    //         state: (name, def) => this.states.set(name, def),
    //         on: (event, fn) => this.on(event as any, fn),
    //     };
    // }
    /** Apply a declarative model object or builder function. */
    loadModel(model: unknown) {
        // TODO: model format
    }
    override update(dt: number) {
        // TODO: update animations.
        super.update(dt);
    }
}
