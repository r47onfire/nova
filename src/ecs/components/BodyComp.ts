import { Body, Rect, Shape, Vec2 } from "@r47onfire/game-math";
import { GameObj } from "../entity/GameObjType";
import { Comp } from "./Comp";

export interface BodyCompOptions {
    isStatic?: boolean;
    sensor?: boolean;
    fixedRotation?: boolean;
}

/**
 * Rigid-body data for an entity: shape + options, and (once the physics system
 * picks the entity up) the live `body`. The PhysicsSystem owns the body
 * lifecycle and the entity<->body pos/angle sync; this comp only fails fast
 * when no physics system is installed, instead of silently doing nothing. Body
 * pos/angle are world space, so body entities belong under an untransformed
 * parent (normally root).
 */
export class BodyComp extends Comp {
    body: Body<GameObj> | undefined;
    constructor(
        public shape: Shape,
        public bodyOptions: BodyCompOptions = {},
    ) {
        super("nova:body");
    }
    override init(this: GameObj) {
        if (!this.screen?.systems.get("nova:physics"))
            this.GAME.fatalError(
                "nova:body needs a PhysicsSystem registered as nova:physics (plug physicsPlugin)",
            );
    }
}
/** Axis-aligned box body centered on the entity. */
export const boxBody = (
    width: number,
    height: number,
    options?: BodyCompOptions,
) =>
    new BodyComp(
        new Rect(new Vec2(-width / 2, -height / 2), new Vec2(width, height)),
        options,
    );
