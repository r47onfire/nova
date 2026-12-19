import { StringMatrix } from "../utils/types";
import { RenderModifiers } from "./RenderModifiers";
import { Vertex, VertexFormat } from "./vertex";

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
}
