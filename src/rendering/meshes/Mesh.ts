import { Color, Vec2 } from "@r47onfire/game-math";
import { sqrt } from "lib0/math.js";
import { StringMatrix } from "../../utils/types";
import { RenderModifiers } from "../RenderModifiers";
import { Vertex, VertexFormat } from "../vertex";

/** The fields of the renderer's default vertex format. */
export type DefaultVertexFields = [
    ["x", "y", "z"],
    ["u", "v"],
    ["r", "g", "b", "a"],
];

/** A vertex in the renderer's default format; every field is optional. */
export type DefaultVertex = Vertex<DefaultVertexFields>;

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
    update() {}

    // Geometry builders for subclasses. They append to vertices/indices,
    // reusing vertex objects already in the array, so a mesh that resets
    // `vertices.length = 0` and rebuilds every draw allocates nothing once
    // it has grown to size. They assume the default vertex format.

    /** Append one vertex; returns its index. */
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
     * Append a triangle fan around (cx, cy) through perimeter points. (GL has
     * TRIANGLE_FAN primitive that does this for us on the GPU, but using that
     * means it won't compose with other things.)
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
     * Append a polyline as segment quads with disc joints. This is the common
     * line-drawing code behind PolylineMesh, LineMesh, and shape outlines.
     */
    protected pl(pts: Vec2[], closed: boolean, width: number, color?: Color) {
        if (pts.length < 2) return;
        const half = width / 2;
        const count = closed ? pts.length : pts.length - 1;
        for (let i = 0; i < count; i++) {
            const a = pts[i]!,
                b = pts[(i + 1) % pts.length]!;
            const dx = b.x - a.x,
                dy = b.y - a.y;
            const len = sqrt(dx * dx + dy * dy) || 1;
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
            // Disc joint at b (except past the end of an open line).
            if (closed || i < count - 1) {
                const center = this.pv(b.x, b.y, color);
                const segments = 8;
                for (let j = 0; j <= segments; j++) {
                    const angle = (j / segments) * Math.PI * 2;
                    this.pv(
                        b.x + Math.cos(angle) * half,
                        b.y + Math.sin(angle) * half,
                        color,
                    );
                    if (j > 0)
                        this.indices.push(center, center + j, center + j + 1);
                }
            }
        }
    }
}
