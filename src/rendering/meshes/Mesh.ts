import { Color, cos, sin, Vec2 } from "@r47onfire/game-math";
import { sqrt } from "lib0/math.js";
import { StringMatrix } from "../../utils/types";
import { DefaultVertex } from "../defaultVertexFormat";
import type { Renderer } from "../Renderer";
import { RenderModifiers } from "../RenderModifiers";
import { Vertex, VertexFormat } from "../vertex";

const DISC_SCRATCH: Vec2[] = [];
const ORDER_SCRATCH: number[] = [];

/** Line join style, as in Kaplay. "none" joins like "bevel". */
export type LineJoin = "none" | "round" | "bevel" | "miter";
/** Line cap style, as in Kaplay. */
export type LineCap = "butt" | "round" | "square";

export class Mesh<F extends StringMatrix> {
    constructor(
        public format: VertexFormat<F>,
        public vertices: Vertex<F>[],
        public indices: number[],
        public mod: RenderModifiers = {},
    ) {}

    /**
     * Recompute vertices/indices from whatever this mesh is tied to. Called by
     * the renderer on every draw, so subclasses that derive their geometry
     * (polygon, sprite) stay current when their inputs mutate. Plain meshes do
     * nothing.
     */
    update(_renderer?: Renderer) {}

    // Geometry builders for subclasses. They append to vertices/indices,
    // reusing vertex objects already in the array, so a mesh that resets
    // `vertices.length = 0` and rebuilds every draw allocates nothing once
    // it has grown to size. They assume the default vertex format.

    /** "push vertex": Append one vertex; returns its index. */
    protected pv(
        x: number,
        y: number,
        color?: Color,
        u?: number,
        v?: number,
    ): number {
        const vertices = this.vertices as DefaultVertex[];
        const i = vertices.length;
        const vertex = (vertices[i] ??= {});
        vertices.length = i + 1;
        vertex.x = x;
        vertex.y = y;
        vertex.u = u;
        vertex.v = v;
        if (color) {
            vertex.r = color.r;
            vertex.g = color.g;
            vertex.b = color.b;
        } else {
            vertex.r = vertex.g = vertex.b = undefined;
        }
        vertex.a = undefined;
        return i;
    }

    /**
     * "push fan": Append a triangle fan around (cx, cy) through perimeter
     * points. (GL has TRIANGLE_FAN primitive that does this for us on the GPU,
     * but using that means it won't compose with other things.)
     */
    protected pf(cx: number, cy: number, pts: Vec2[], color?: Color) {
        const center = this.pv(cx, cy, color);
        for (let i = 0; i < pts.length; i++) {
            this.pv(pts[i]!.x, pts[i]!.y, color);
            if (i > 0) this.indices.push(center, center + i, center + i + 1);
        }
        // Close the fan back to the first perimeter point.
        if (pts.length > 2)
            this.indices.push(center, center + pts.length, center + 1);
    }

    /** Disc of radius half around (cx, cy): round cap / joint / dot. */
    protected pd(cx: number, cy: number, half: number, color?: Color) {
        const segments = 8;
        for (let j = 0; j < segments; j++) {
            const angle = (j / segments) * Math.PI * 2;
            const point = (DISC_SCRATCH[j] ??= new Vec2());
            point.x = cx + cos(angle) * half;
            point.y = cy + sin(angle) * half;
        }
        this.pf(cx, cy, DISC_SCRATCH, color);
    }

    /**
     * "push line": Append a polyline as one triangle strip of vertex pairs,
     * ported from Kaplay's drawLines (bevel/round/miter joins, butt/round/
     * square caps). A strip, not segment quads plus discs, so translucent lines
     * do not draw over themselves at joints. A single point draws a dot (disc
     * for round cap, square for square cap, nothing for butt).
     */
    protected pl(
        pts: Vec2[],
        closed: boolean,
        width: number,
        color?: Color,
        join: LineJoin = "round",
        cap: LineCap = "round",
    ) {
        const half = width / 2;
        // Effective point count, skipping consecutive repeats (and the
        // closed wrap repeat) without allocating a filtered copy: index
        // through a small remap built on the fly is overkill, so walk with
        // prev/next pointers instead. First, find first/last distinct pts.
        let first = -1;
        let last = -1;
        let distinct = 0;
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i]!;
            if (first < 0) {
                first = last = i;
                distinct = 1;
            } else if (p.x !== pts[last]!.x || p.y !== pts[last]!.y) {
                last = i;
                distinct++;
            }
        }
        if (distinct === 0) return;
        if (distinct === 1) {
            const p = pts[first]!;
            if (cap === "round") this.pd(p.x, p.y, half, color);
            else if (cap === "square") {
                const base = this.vertices.length;
                this.pv(p.x - half, p.y - half, color);
                this.pv(p.x + half, p.y - half, color);
                this.pv(p.x + half, p.y + half, color);
                this.pv(p.x - half, p.y + half, color);
                this.indices.push(
                    base,
                    base + 1,
                    base + 3,
                    base + 1,
                    base + 2,
                    base + 3,
                );
            }
            return;
        }
        const loop = closed;
        const base = this.vertices.length;
        let pairs = 0;
        const pair = (x1: number, y1: number, x2: number, y2: number) => {
            this.pv(x1, y1, color);
            this.pv(x2, y2, color);
            pairs++;
        };
        // Segment from a to b: unit direction (dx, dy), normal (nx, ny)
        // scaled by half.
        const seg = (a: Vec2, b: Vec2) => {
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = sqrt(dx * dx + dy * dy);
            return {
                dx,
                dy,
                len,
                nx: (dy / len) * half,
                ny: (-dx / len) * half,
            };
        };
        // Distinct points in order, wrapping for a loop. Kaplay walks
        // pts[1..] with the previous segment seeded from the wrap segment
        // for loops; here the walk visits each distinct point once as a
        // join (loop) or endpoints plus joins (open).
        const order = ORDER_SCRATCH;
        order.length = 0;
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i]!;
            const prev = order.length ? pts[order[order.length - 1]!]! : null;
            if (!prev || p.x !== prev.x || p.y !== prev.y) order.push(i);
        }
        if (loop && order.length > 1) {
            const a = pts[order[0]!]!;
            const b = pts[order[order.length - 1]!]!;
            if (a.x === b.x && a.y === b.y) order.pop();
        }
        const n = order.length;
        const at = (i: number) => pts[order[((i % n) + n) % n]!]!;

        const capFan = (p: Vec2, s: ReturnType<typeof seg>, start: boolean) => {
            if (cap === "square") {
                const dirx = (s.dx / s.len) * half * (start ? -1 : 1);
                const diry = (s.dy / s.len) * half * (start ? -1 : 1);
                pair(
                    p.x + dirx - s.nx,
                    p.y + diry - s.ny,
                    p.x + dirx + s.nx,
                    p.y + diry + s.ny,
                );
            } else if (cap === "round") {
                const steps = Math.max(half, 10);
                const angle = Math.PI / steps;
                const cs = cos(angle);
                const sn = sin(angle);
                let vx = s.nx;
                let vy = s.ny;
                for (let j = 0; j < steps; j++) {
                    if (start) {
                        pair(p.x, p.y, p.x - vx, p.y - vy);
                        const nvx = vx * cs - vy * sn;
                        vy = vx * sn + vy * cs;
                        vx = nvx;
                    } else {
                        const nvx = vx * cs - vy * sn;
                        vy = vx * sn + vy * cs;
                        vx = nvx;
                        pair(p.x, p.y, p.x + vx, p.y + vy);
                    }
                }
            }
        };

        if (!loop) {
            const s = seg(at(0), at(1));
            capFan(at(0), s, true);
            pair(
                at(0).x - s.nx,
                at(0).y - s.ny,
                at(0).x + s.nx,
                at(0).y + s.ny,
            );
        }

        const joins = loop ? n : n - 2;
        for (let j = 0; j < joins; j++) {
            const i = loop ? j : j + 1;
            const pt = at(i);
            const s1 = seg(at(i - 1), pt);
            const s2 = seg(pt, at(i + 1));
            const det = s1.dx * s2.dy - s1.dy * s2.dx;
            if (Math.abs(det) / (s1.len * s2.len) < 0.05) {
                pair(pt.x - s1.nx, pt.y - s1.ny, pt.x + s1.nx, pt.y + s1.ny);
                if (s1.dx * s2.dx + s1.dy * s2.dy < 0)
                    pair(
                        pt.x + s1.nx,
                        pt.y + s1.ny,
                        pt.x - s1.nx,
                        pt.y - s1.ny,
                    );
                continue;
            }
            // Intersection of the offset lines on one side: offset point
            // plus lambda along s1. side -1 = -normal side, +1 = +normal.
            const intersect = (side: number) => {
                const lambda =
                    ((side * s2.nx - side * s1.nx) * s2.dy -
                        (side * s2.ny - side * s1.ny) * s2.dx) /
                    det;
                return {
                    x: pt.x + side * s1.nx + s1.dx * lambda,
                    y: pt.y + side * s1.ny + s1.dy * lambda,
                };
            };
            if (join === "miter") {
                const a = intersect(-1);
                const b = intersect(1);
                pair(a.x, a.y, b.x, b.y);
            } else {
                // Inner side is -normal when turning one way, +normal the
                // other (Kaplay: det > 0 -> inner is -normal side).
                const innerSide = det > 0 ? -1 : 1;
                const inner = intersect(innerSide);
                if (join === "round") {
                    const steps = Math.max(half, 10);
                    const angleBetween = Math.atan2(
                        s1.nx * s2.ny - s1.ny * s2.nx,
                        s1.nx * s2.nx + s1.ny * s2.ny,
                    );
                    const angle = angleBetween / steps;
                    const cs = cos(angle);
                    const sn = sin(angle);
                    // Kaplay sweeps a vector of length 2*half from the
                    // inner intersection, starting at the outer offset.
                    let vx = -innerSide * s1.nx * 2;
                    let vy = -innerSide * s1.ny * 2;
                    for (let k = 0; k <= steps; k++) {
                        if (innerSide < 0)
                            pair(inner.x, inner.y, inner.x + vx, inner.y + vy);
                        else pair(inner.x + vx, inner.y + vy, inner.x, inner.y);
                        const nvx = vx * cs - vy * sn;
                        vy = vx * sn + vy * cs;
                        vx = nvx;
                    }
                } else {
                    // bevel / none
                    if (innerSide < 0) {
                        pair(inner.x, inner.y, pt.x + s1.nx, pt.y + s1.ny);
                        pair(inner.x, inner.y, pt.x + s2.nx, pt.y + s2.ny);
                    } else {
                        pair(pt.x - s1.nx, pt.y - s1.ny, inner.x, inner.y);
                        pair(pt.x - s2.nx, pt.y - s2.ny, inner.x, inner.y);
                    }
                }
            }
        }

        if (!loop) {
            const end = at(n - 1);
            const s = seg(at(n - 2), end);
            pair(end.x - s.nx, end.y - s.ny, end.x + s.nx, end.y + s.ny);
            capFan(end, s, false);
        }

        const stripPairs = loop ? pairs : pairs - 1;
        for (let i = 0; i < stripPairs; i++) {
            const a = base + i * 2;
            const b = base + ((i + 1) % pairs) * 2;
            this.indices.push(a + 1, a, b, b, b + 1, a + 1);
        }
    }
}
