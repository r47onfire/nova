import { Holder, Registry } from "../../registry/Registry";
import { StringMatrix } from "../../utils/types";
import { RenderModifiers } from "../RenderModifiers";
import { SpriteID } from "../Sprite";
import { TexRegion } from "../Renderer";
import { VertexFormat } from "../vertex";
import { Mesh } from "./Mesh";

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

    #region: Holder<TexRegion>;

    constructor(
        format: VertexFormat<F>,
        /** Sprite to texture with, by id. */
        public sprite: SpriteID,
        sprites: Registry<TexRegion>,
        mod: RenderModifiers = {},
    ) {
        super(format, [{}, {}, {}, {}] as never, [0, 1, 3, 1, 2, 3], mod);
        this.#region = sprites.getDeferred(sprite);
        this.update();
    }

    override update() {
        if (!this.#region.isBound()) {
            this.indices.length = 0;
            return;
        }
        const sprite = this.#region.get();
        this.mod.tex = this.sprite;
        const w = this.width || sprite.width;
        const h = this.height || sprite.height;
        const u0 = this.flipX ? 1 : 0,
            u1 = this.flipX ? 0 : 1,
            v0 = this.flipY ? 1 : 0,
            v1 = this.flipY ? 0 : 1;
        this.vertices.length = 0;
        // topleft, topright, bottomright, bottomleft
        this.pv(0, 0, undefined, u0, v0);
        this.pv(w, 0, undefined, u1, v0);
        this.pv(w, h, undefined, u1, v1);
        this.pv(0, h, undefined, u0, v1);
        if (this.indices.length === 0) this.indices.push(0, 1, 3, 1, 2, 3);
    }
}
