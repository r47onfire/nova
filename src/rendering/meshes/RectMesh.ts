import { Rect, Vec2, Vec2_set } from "@r47onfire/game-math";
import { StringMatrix } from "../../utils/types";
import { ShapeMesh } from "./ShapeMesh";

/** Draws a {@link Rect} shape. */
export class RectMesh<F extends StringMatrix> extends ShapeMesh<F, Rect> {
    protected override f() {
        const {
            color,
            shape: {
                pos: { x, y },
                width: w,
                height: h,
            },
        } = this;
        this.pv(x, y, color);
        this.pv(x + w, y, color);
        this.pv(x + w, y + h, color);
        this.pv(x, y + h, color);
        this.indices.push(0, 1, 3, 1, 2, 3);
    }

    protected override o(): Vec2[] {
        const {
            shape: {
                pos: { x, y },
                width: w,
                height: h,
            },
        } = this;
        const pts = this.outlinePts;
        pts.length = 4;
        for (let i = 0; i < 4; i++) pts[i] ??= new Vec2();
        Vec2_set(pts[0]!, x, y);
        Vec2_set(pts[1]!, x + w, y);
        Vec2_set(pts[2]!, x + w, y + h);
        Vec2_set(pts[3]!, x, y + h);
        return pts;
    }
}
