import { MergeObject } from "@r47onfire/game-math";
import { Comp } from "../components/Comp";
import { Actor } from "./Actor";
import { Bone } from "./Bone";

/**
 * An entity with component fields merged in: GameObj<SpriteComp|BodyComp> has
 * .sprite and .body. add()/spawn() infer the union from the comp tuple
 * (GameObj<T[number]>, Kaplay-style), so fields are actually surfaced.
 */
export type GameObj<T = unknown> = Bone & MergeComps<T>;
/** An Actor with component fields merged in. */
export type ActorObj<T = unknown> = Actor & MergeComps<T>;

type MergeComps<T> = MergeObject<StripCompTypes<T>>;
type StripCompTypes<T> = {
    [K in keyof T]: K extends keyof Comp ? never : T[K];
};
