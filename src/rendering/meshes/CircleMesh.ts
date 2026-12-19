import { Circle, Vec2 } from "@r47onfire/game-math";
import { StringMatrix } from "../../utils/types";
import { FanShapeMesh } from "./FanShapeMesh";

/** Draws a {@link Circle} shape. */
export class CircleMesh<F extends StringMatrix> extends FanShapeMesh<
    F,
    Circle
> {
    protected override c(): Vec2 {
        return this.shape.center;
    }

    protected override p(out: Vec2[]): Vec2[] {
        const { center, radius } = this.shape;
        return this.ep(out, center.x, center.y, radius, radius, 0);
    }
}
