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

        // Segment quads. At a joint, the inner corner of each quad is
        // trimmed to where the two inner edges cross, so the quads do not
        // overlap each other either (the outer corner stays put; the disc
        // wedge fills the gap). The inner crossing is always near the
        // joint, unlike the outer miter point at a sharp spike.
        const segOf = (i: number) => {
            const a = at(i);
            const b = at(i + 1);
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = sqrt(dx * dx + dy * dy);
            return { dx, dy, nx: (-dy / len) * half, ny: (dx / len) * half };
        };
        // Inner corner at joint i for the segment on one side: intersect
        // this segment's inner edge line with the other segment's.
        const innerCorner = (
            i: number,
            seg: ReturnType<typeof segOf>,
            other: ReturnType<typeof segOf>,
        ) => {
            const p = at(i);
            const det = seg.dx * other.dy - seg.dy * other.dx;
            if (det === 0) return null;
            // Inner side: the side towards the turn. det > 0 (turning
            // towards +normal of seg) makes +normal the inner side.
            const side = det > 0 ? 1 : -1;
            const ox = p.x + side * seg.nx;
            const oy = p.y + side * seg.ny;
            const lambda =
                ((p.x + side * other.nx - ox) * other.dy -
                    (p.y + side * other.ny - oy) * other.dx) /
                det;
            return {
                x: ox + seg.dx * lambda,
                y: oy + seg.dy * lambda,
                side,
            };
        };
        const count = closed ? n : n - 1;
        for (let i = 0; i < count; i++) {
            const a = at(i);
            const b = at(i + 1);
            const seg = segOf(i);
            const { nx, ny } = seg;
            let ax1 = a.x + nx,
                ay1 = a.y + ny,
                ax2 = a.x - nx,
                ay2 = a.y - ny;
            let bx1 = b.x + nx,
                by1 = b.y + ny,
                bx2 = b.x - nx,
                by2 = b.y - ny;
            if (closed || i > 0) {
                const c = innerCorner(i, seg, segOf(i - 1));
                if (c) {
                    if (c.side > 0) {
                        ax1 = c.x;
                        ay1 = c.y;
                    } else {
                        ax2 = c.x;
                        ay2 = c.y;
                    }
                }
            }
            if (closed || i < count - 1) {
                const c = innerCorner(i + 1, seg, segOf(i + 1));
                if (c) {
                    if (c.side > 0) {
                        bx1 = c.x;
                        by1 = c.y;
                    } else {
                        bx2 = c.x;
                        by2 = c.y;
                    }
                }
            }
            const base = this.vertices.length;
            this.pv(ax1, ay1, color);
            this.pv(bx1, by1, color);
            this.pv(bx2, by2, color);
            this.pv(ax2, ay2, color);
            this.indices.push(
                base,
                base + 1,
                base + 3,
                base + 1,
                base + 2,
                base + 3,
            );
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
