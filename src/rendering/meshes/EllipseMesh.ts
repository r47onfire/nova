import { Ellipse, Vec2 } from "@r47onfire/game-math";
import { StringMatrix } from "../../utils/types";
import { FanShapeMesh } from "./FanShapeMesh";

/** Draws an {@link Ellipse} shape, honoring its angle. */
export class EllipseMesh<F extends StringMatrix> extends FanShapeMesh<
    F,
    Ellipse
> {
    protected override c(): Vec2 {
        return this.shape.center;
    }

    protected override p(out: Vec2[]): Vec2[] {
        const { center, radiusX, radiusY, angle } = this.shape;
        return this.ep(out, center.x, center.y, radiusX, radiusY, angle);
    }
}
