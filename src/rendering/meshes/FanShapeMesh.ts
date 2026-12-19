import { clamp, Shape, Vec2 } from "@r47onfire/game-math";
import { ceil, max } from "lib0/math";
import { StringMatrix } from "../../utils/types";
import { ShapeMesh } from "./ShapeMesh";

/**
 * A shape drawn as a triangle fan: circle, ellipse, point. Subclasses supply
 * the center and perimeter; the outline is the perimeter polyline.
 */
export abstract class FanShapeMesh<
    F extends StringMatrix,
    S extends Shape,
> extends ShapeMesh<F, S> {
    /** Perimeter segments; 0 picks from the radius. */
    segments = 0;

    protected abstract c(): Vec2;

    /** Fill `out` with perimeter points, reusing Vec2s. */
    protected abstract p(out: Vec2[]): Vec2[];

    protected override f() {
        const c = this.c();
        this.pf(c.x, c.y, this.p(this.outlinePts), this.color);
    }

    protected override o(): Vec2[] {
        return this.p(this.outlinePts);
    }

    /** Fill `out` with ellipse perimeter points, reusing Vec2s. */
    protected ep(
        out: Vec2[],
        cx: number,
        cy: number,
        rx: number,
        ry: number,
        angleDegrees: number,
    ): Vec2[] {
        const segments = this.segments || clamp(ceil(max(rx, ry)), 12, 64);
        out.length = segments;
        const rot = (angleDegrees * Math.PI) / 180;
        const cosR = Math.cos(rot),
            sinR = Math.sin(rot);
        for (let i = 0; i < segments; i++) {
            const a = (i / segments) * Math.PI * 2;
            const ex = Math.cos(a) * rx,
                ey = Math.sin(a) * ry;
            const p = (out[i] ??= new Vec2());
            p.x = cx + ex * cosR - ey * sinR;
            p.y = cy + ex * sinR + ey * cosR;
        }
        return out;
    }
}
