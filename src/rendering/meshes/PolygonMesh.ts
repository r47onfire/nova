import { Polygon, triangulate, Vec2 } from "@r47onfire/game-math";
import { StringMatrix } from "../../utils/types";
import { ShapeMesh } from "./ShapeMesh";

/**
 * Draws a {@link Polygon} shape (convex or concave). Indices are recomputed on
 * every draw so mutating the polygon's points in place "just works".
 */
export class PolygonMesh<F extends StringMatrix> extends ShapeMesh<F, Polygon> {
    protected override f() {
        const pts = this.shape.pts;
        for (let i = 0; i < pts.length; i++)
            this.pv(pts[i]!.x, pts[i]!.y, this.color);
        const indices = triangulate(pts);
        for (let i = 0; i < indices.length; i++) this.indices.push(indices[i]!);
    }

    protected override o(): Vec2[] {
        return this.shape.pts;
    }
}
