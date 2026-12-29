import { Vec2 } from "@r47onfire/game-math";
import { Renderer } from "../../rendering/Renderer";
import { SpriteID } from "../../rendering/Sprite";
import { GameObj } from "../entity/GameObjType";
import { Comp } from "./Comp";

/** Draws a sprite at the object's position (transform applied by drawTree). */
export class SpriteComp extends Comp {
    constructor(
        public sprite: SpriteID,
        public width?: number,
        public height?: number,
    ) {
        super("nova:sprite");
    }
    override draw(this: GameObj<SpriteComp>, renderer: Renderer) {
        renderer.drawSprite({
            sprite: this.sprite,
            pos: new Vec2(0, 0),
            width: this.width,
            height: this.height,
            ...this.mod,
        });
    }
}
export const sprite = (id: SpriteID, width?: number, height?: number) =>
    new SpriteComp(id, width, height);
