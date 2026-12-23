import { Color, Vec2 } from "@r47onfire/game-math";
import { StringMatrix } from "../../utils/types";
import { RenderModifiers } from "../RenderModifiers";
import { VertexFormat } from "../vertex";
import { Mesh, type LineCap, type LineJoin } from "./Mesh";

/**
 * A polyline through `pts`, drawn as one triangle strip. Superclass of
 * ShapeMesh, whose outline is a closed polyline.
 */
export class PolylineMesh<F extends StringMatrix> extends Mesh<F> {
    /** Line color. Default is white (so `mod.color` alone also works). */
    color?: Color;
    width = 1;
    closed = false;
    join: LineJoin = "round";
    cap: LineCap = "round";

    constructor(
        format: VertexFormat<F>,
        public pts: Vec2[] = [],
        mod: RenderModifiers = {},
    ) {
        super(format, [], [], mod);
    }

    override update() {
        this.vertices.length = 0;
        this.indices.length = 0;
        this.pl(
            this.pts,
            this.closed,
            this.width,
            this.color,
            this.join,
            this.cap,
        );
    }
}
