import { Color, cos, sin, Vec2 } from "@r47onfire/game-math";
import { sqrt } from "lib0/math.js";
import { StringMatrix } from "../../utils/types";
import { DefaultVertex } from "../defaultVertexFormat";
import type { Renderer } from "../Renderer";
import { RenderModifiers } from "../RenderModifiers";
import { Vertex, VertexFormat } from "../vertex";

const DISC_SCRATCH: Vec2[] = [];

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

    /**
     * "push line": Append a polyline as segment quads with disc joints. This is
     * the common line-drawing code behind PolylineMesh, LineMesh, and shape
     * outlines.
     */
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

    protected pl(pts: Vec2[], closed: boolean, width: number, color?: Color) {
        if (pts.length === 0) return;
        // Round caps and joints: a disc at every point. This also makes
        // a zero-length line (one point, or repeated points) draw a dot.
        for (let i = 0; i < pts.length; i++) {
            // Skip consecutive repeats (and the closed wrap repeat) so a
            // zero-length line draws exactly one disc, not one per point.
            const prev = pts[(i + pts.length - 1) % pts.length]!;
            if (pts[i]!.x === prev.x && pts[i]!.y === prev.y) {
                if (i > 0 && (closed || i < pts.length)) continue;
                if (closed && i === pts.length - 1) continue;
            }
            this.pd(pts[i]!.x, pts[i]!.y, width / 2, color);
        }
        if (pts.length < 2) return;
        const half = width / 2;
        const count = closed ? pts.length : pts.length - 1;
        for (let i = 0; i < count; i++) {
            const a = pts[i]!,
                b = pts[(i + 1) % pts.length]!;
            const dx = b.x - a.x,
                dy = b.y - a.y;
            const len = sqrt(dx * dx + dy * dy);
            if (len === 0) continue;
            const nx = (-dy / len) * half,
                ny = (dx / len) * half;
            const base = this.vertices.length;
            this.pv(a.x + nx, a.y + ny, color);
            this.pv(b.x + nx, b.y + ny, color);
            this.pv(b.x - nx, b.y - ny, color);
            this.pv(a.x - nx, a.y - ny, color);
            this.indices.push(
                base,
                base + 1,
                base + 3,
                base + 1,
                base + 2,
                base + 3,
            );
        }
    }
}
