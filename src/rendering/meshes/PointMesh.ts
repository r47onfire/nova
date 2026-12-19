import { Point, Vec2 } from "@r47onfire/game-math";
import { StringMatrix } from "../../utils/types";
import { FanShapeMesh } from "./FanShapeMesh";

/** Draws a {@link Point} shape as a small disc. */
export class PointMesh<F extends StringMatrix> extends FanShapeMesh<F, Point> {
    /** Disc radius in pixels. */
    radius = 2;

    protected override c(): Vec2 {
        return this.shape.pt;
    }

    protected override p(out: Vec2[]): Vec2[] {
        const { pt } = this.shape;
        return this.ep(out, pt.x, pt.y, this.radius, this.radius, 0);
    }
}
