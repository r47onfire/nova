import { Color, cos, sin, Vec2 } from "@r47onfire/game-math";
import { ceil, max, sqrt } from "lib0/math";
import { StringMatrix } from "../../utils/types";
import { DefaultVertex } from "../defaultVertexFormat";
import type { Renderer } from "../Renderer";
import { RenderModifiers } from "../RenderModifiers";
import { Vertex, VertexFormat } from "../vertex";

const DISC_SCRATCH: Vec2[] = [];
const ORDER_SCRATCH: number[] = [];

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

    /** Disc of around (cx, cy): round cap / joint / dot. */
    protected pd(cx: number, cy: number, radius: number, color?: Color) {
        const segments = 8;
        for (let j = 0; j < segments; j++) {
            const angle = (j / segments) * Math.PI * 2;
            const point = (DISC_SCRATCH[j] ??= new Vec2());
            point.x = cx + cos(angle) * radius;
            point.y = cy + sin(angle) * radius;
        }
        this.pf(cx, cy, DISC_SCRATCH, color);
    }

    /**
     * "push line": Append a polyline as segment quads plus, at each point, only
     * the part of the round disc the adjacent quads do not already cover. A
     * segment quad covers the half-disc facing its other end, so the uncovered
     * part is the wedge facing away from both neighbors: a semicircle at an
     * endpoint, a quarter disc at a right-angle joint, nothing on a straight
     * run, and a small round tip at a sharp spike. Nothing overlaps, so
     * translucent lines do not double-draw at joints, and sharp corners keep
     * their shape. A single point draws one disc.
     */
    protected pl(pts: Vec2[], closed: boolean, width: number, color?: Color) {
        const half = width / 2;
        // Distinct points in order, skipping consecutive repeats and the
        // closed wrap repeat.
        const order = ORDER_SCRATCH;
        order.length = 0;
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i]!;
            const prev = order.length ? pts[order[order.length - 1]!]! : null;
            if (!prev || p.x !== prev.x || p.y !== prev.y) order.push(i);
        }
        if (closed && order.length > 1) {
            const a = pts[order[0]!]!;
            const b = pts[order[order.length - 1]!]!;
            if (a.x === b.x && a.y === b.y) order.pop();
        }
        const n = order.length;
        if (n === 0) return;
        const at = (i: number) => pts[order[((i % n) + n) % n]!]!;
        if (n === 1) {
            this.pd(at(0).x, at(0).y, half, color);
            return;
        }

        // Segment rectangles, centered on each segment, each clipped by
        // the angle-bisector half-plane at its joints (keeping the side
        // containing the segment's midpoint). Adjacent rectangles then
        // share exactly the bisector edge -- usually a pentagon, three
        // triangles -- instead of overlapping on the inner side. The
        // bisector line itself is bounded by the rectangle, so sharp
        // corners do not spike. Disc wedges below fill the outer gap.
        const count = closed ? n : n - 1;
        // Polygon scratch, reused: rectangle corners, clipped in place.
        const poly: number[] = [];
        const clipped: number[] = [];
        for (let i = 0; i < count; i++) {
            const a = at(i);
            const b = at(i + 1);
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = sqrt(dx * dx + dy * dy);
            const nx = (-dy / len) * half;
            const ny = (dx / len) * half;
            poly.length = 0;
            poly.push(
                a.x + nx,
                a.y + ny,
                b.x + nx,
                b.y + ny,
                b.x - nx,
                b.y - ny,
                a.x - nx,
                a.y - ny,
            );
            const midx = (a.x + b.x) / 2;
            const midy = (a.y + b.y) / 2;
            // Clip by the bisector at joint j (a if start, b if end):
            // bisector direction is the sum of the unit vectors towards
            // the two neighbors; keep the midpoint's side.
            const clipJoint = (j: number) => {
                const p = at(j);
                const q1 = at(j - 1);
                const q2 = at(j + 1);
                let ux = q1.x - p.x;
                let uy = q1.y - p.y;
                let l = sqrt(ux * ux + uy * uy);
                ux /= l;
                uy /= l;
                let vx = q2.x - p.x;
                let vy = q2.y - p.y;
                l = sqrt(vx * vx + vy * vy);
                vx /= l;
                vy /= l;
                // Bisector direction; for a straight run it vanishes and
                // there is nothing to clip.
                const bx = ux + vx;
                const by = uy + vy;
                if (bx * bx + by * by < 1e-12) return;
                // Signed distance side: cross(bisector, point - p).
                const side = (x: number, y: number) =>
                    bx * (y - p.y) - by * (x - p.x);
                const keep = Math.sign(side(midx, midy)) || 1;
                clipped.length = 0;
                const m = poly.length / 2;
                for (let k = 0; k < m; k++) {
                    const x1 = poly[k * 2]!;
                    const y1 = poly[k * 2 + 1]!;
                    const x2 = poly[((k + 1) % m) * 2]!;
                    const y2 = poly[((k + 1) % m) * 2 + 1]!;
                    const d1 = side(x1, y1) * keep;
                    const d2 = side(x2, y2) * keep;
                    if (d1 >= 0) clipped.push(x1, y1);
                    if (d1 >= 0 !== d2 >= 0) {
                        const t = d1 / (d1 - d2);
                        clipped.push(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t);
                    }
                }
                poly.length = 0;
                for (let k = 0; k < clipped.length; k++) poly.push(clipped[k]!);
            };
            if (closed || i > 0) clipJoint(i);
            if (closed || i < count - 1) clipJoint(i + 1);
            const base = this.vertices.length;
            const m = poly.length / 2;
            for (let k = 0; k < m; k++)
                this.pv(poly[k * 2]!, poly[k * 2 + 1]!, color);
            for (let k = 1; k + 1 < m; k++)
                this.indices.push(base, base + k, base + k + 1);
        }

        // Uncovered disc wedge at each point.
        for (let i = 0; i < n; i++) {
            const p = at(i);
            const hasPrev = closed || i > 0;
            const hasNext = closed || i < n - 1;
            // Wedge of directions with dot <= 0 against every neighbor
            // direction, as an angular interval [start, start + sweep].
            let start = 0;
            let sweep = Math.PI * 2;
            const clip = (q: Vec2) => {
                // Keep angles within [a + PI/2, a + 3PI/2], a = direction
                // to the neighbor.
                const a = Math.atan2(q.y - p.y, q.x - p.x) + Math.PI / 2;
                if (sweep >= Math.PI * 2) {
                    start = a;
                    sweep = Math.PI;
                    return;
                }
                // Intersect [start, start+sweep] with [a, a+PI] modulo
                // 2PI: try the shifts of a and keep the best overlap.
                let bestStart = start;
                let bestSweep = 0;
                for (let k = -1; k <= 1; k++) {
                    const lo = a + k * Math.PI * 2;
                    const newStart = Math.max(start, lo);
                    const newSweep =
                        Math.min(start + sweep, lo + Math.PI) - newStart;
                    if (newSweep > bestSweep) {
                        bestStart = newStart;
                        bestSweep = newSweep;
                    }
                }
                start = bestStart;
                sweep = bestSweep;
            };
            if (hasPrev) clip(at(i - 1));
            if (hasNext) clip(at(i + 1));
            if (sweep <= 0) continue;
            const steps = max(1, ceil((sweep / (Math.PI * 2)) * 16));
            const center = this.pv(p.x, p.y, color);
            for (let j = 0; j <= steps; j++) {
                const angle = start + (sweep * j) / steps;
                this.pv(
                    p.x + cos(angle) * half,
                    p.y + sin(angle) * half,
                    color,
                );
                if (j > 0)
                    this.indices.push(center, center + j, center + j + 1);
            }
        }
    }
}
