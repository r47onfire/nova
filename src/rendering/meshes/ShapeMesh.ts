import { Color, Shape, Vec2 } from "@r47onfire/game-math";
import { StringMatrix } from "../../utils/types";
import { RenderModifiers } from "../RenderModifiers";
import { VertexFormat } from "../vertex";
import type { LineJoin } from "./Mesh";
import { PolylineMesh } from "./PolylineMesh";

export interface OutlineOpt {
    width: number;
    color?: Color;
    join?: LineJoin;
}

/**
 * A mesh that draws one game-math {@link Shape}. The shape is the single source
 * of truth -- the same shape object a component provides through its shape
 * trait can feed both rendering (this mesh) and physics -- and {@link update}
 * recomputes the geometry from it on every draw, so mutating the shape in place
 * just works.
 *
 * Fill and outline are one mesh: fill vertices carry {@link color} (the
 * inherited polyline color), outline vertices carry the outline color, and
 * `mod.color` tints both. The outline itself is the inherited polyline
 * machinery: subclasses supply its points through {@link o}.
 */
export abstract class ShapeMesh<
    F extends StringMatrix,
    S extends Shape,
> extends PolylineMesh<F> {
    /** Default true; false draws only the outline. */
    fill = true;
    outline?: OutlineOpt;
    /** Scratch outline points, reused across updates. */
    protected outlinePts: Vec2[] = [];

    constructor(
        format: VertexFormat<F>,
        public shape: S,
        mod: RenderModifiers = {},
    ) {
        super(format, [], mod);
        this.closed = true;
    }

    /** Append the filled geometry. Vertices/indices start empty. */
    protected abstract f(): void;

    /**
     * The shape's outline as a closed polyline, or null if the shape has no
     * outline separate from its fill (line). May reuse scratch.
     */
    protected abstract o(): Vec2[] | null;

    override update() {
        this.vertices.length = 0;
        this.indices.length = 0;
        if (this.fill) this.f();
        if (this.outline || !this.fill) {
            const pts = this.o();
            if (pts)
                this.pl(
                    pts,
                    true,
                    this.outline?.width ?? 1,
                    this.outline?.color ?? this.color,
                    this.outline?.join ?? "round",
                );
        }
    }
}
