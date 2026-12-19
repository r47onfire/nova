import { Line, Vec2 } from "@r47onfire/game-math";
import { StringMatrix } from "../../utils/types";
import { ShapeMesh } from "./ShapeMesh";

/**
 * Draws a {@link Line} shape at {@link width} (the inherited polyline width). A
 * line is its own outline, so `fill`/`outline` don't apply.
 */
export class LineMesh<F extends StringMatrix> extends ShapeMesh<F, Line> {
    protected override f() {
        const pts = this.outlinePts;
        pts.length = 2;
        pts[0] = this.shape.p1;
        pts[1] = this.shape.p2;
        this.pl(pts, false, this.width, this.color);
    }

    protected override o(): Vec2[] | null {
        return null;
    }
}
