import { triangulate, Vec2 } from "@r47onfire/game-math";
import { Holder } from "../registry/Registry";
import { StringMatrix } from "../utils/types";
import { DefaultVertex, Mesh } from "./Mesh";
import { RenderModifiers } from "./RenderModifiers";
import { Sprite, spriteHeight, spriteWidth } from "./Sprite";
import { VertexFormat } from "./vertex";

/**
 * A filled polygon (convex or concave) through `points`. Indices and vertex x/y
 * positions are recomputed on every draw so mutating the points in place "just
 * works".
 */
export class PolygonMesh<F extends StringMatrix> extends Mesh<F> {
    constructor(
        format: VertexFormat<F>,
        public points: Vec2[],
        mod: RenderModifiers = {},
    ) {
        super(format, [], [], mod);
        this.update();
    }

    override update() {
        const points = this.points;
        const vertices = this.vertices as DefaultVertex[];
        vertices.length = points.length;
        for (let i = 0; i < points.length; i++) {
            const v = (vertices[i] ??= new Vec2());
            v.x = points[i]!.x;
            v.y = points[i]!.y;
        }
        this.indices = triangulate(points);
    }
}

/**
 * A quad textured with one sprite from `game.sprites`, sized to the sprite's
 * pixel size unless `width`/`height` override it. Tied to the sprite by holder,
 * so it picks up the sprite when it registers and follows repacks;
 * {@link update} (called by the renderer on every draw) refreshes the size and
 * texture. Draws nothing while the sprite is unregistered.
 */
export class SpriteMesh<F extends StringMatrix> extends Mesh<F> {
    /** Drawn width in pixels; 0 means the sprite's own width. */
    width = 0;
    /** Drawn height in pixels; 0 means the sprite's own height. */
    height = 0;
    flipX = false;
    flipY = false;

    constructor(
        format: VertexFormat<F>,
        public sprite: Holder<Sprite>,
        mod: RenderModifiers = {},
    ) {
        super(format, [{}, {}, {}, {}] as never, [0, 1, 3, 1, 2, 3], mod);
        this.update();
    }

    override update() {
        if (!this.sprite.isBound()) {
            this.indices.length = 0;
            return;
        }
        const sprite = this.sprite.get();
        this.mod.tex = this.sprite.id;
        const w = this.width || spriteWidth(sprite);
        const h = this.height || spriteHeight(sprite);
        const u0 = this.flipX ? 1 : 0,
            u1 = this.flipX ? 0 : 1,
            v0 = this.flipY ? 1 : 0,
            v1 = this.flipY ? 0 : 1;
        const vertices = this.vertices as DefaultVertex[];
        // topleft, topright, bottomright, bottomleft
        setVertex(vertices[0]!, 0, 0, u0, v0);
        setVertex(vertices[1]!, w, 0, u1, v0);
        setVertex(vertices[2]!, w, h, u1, v1);
        setVertex(vertices[3]!, 0, h, u0, v1);
        if (this.indices.length === 0) this.indices.push(0, 1, 3, 1, 2, 3);
    }
}

function setVertex(
    v: DefaultVertex,
    x: number,
    y: number,
    u: number,
    w: number,
) {
    v.x = x;
    v.y = y;
    v.u = u;
    v.v = w;
}
