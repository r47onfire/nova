import { Color, Vec2 } from "@r47onfire/game-math";
import { StringMatrix } from "../../utils/types";
import { Mesh } from "../Mesh";
import { RenderModifiers } from "../RenderModifiers";
import { VertexFormat } from "../vertex";

/**
 * A polyline through `pts`, drawn as segment quads with disc joints. Superclass
 * of ShapeMesh, whose outline is a closed polyline.
 */
export class PolylineMesh<F extends StringMatrix> extends Mesh<F> {
    /** Line color. Default is white (so `mod.color` alone also works). */
    color?: Color;
    width = 1;
    closed = false;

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
        this.pl(this.pts, this.closed, this.width, this.color);
    }
}
