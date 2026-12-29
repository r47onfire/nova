import { StringMatrix } from "@r47onfire/game-math";
import type { Renderer } from "../Renderer";
import { RenderModifiers } from "../RenderModifiers";
import { SpriteID } from "../Sprite";
import { VertexFormat } from "../vertex";
import { Mesh } from "./Mesh";

// Scratch for spriteSize's out-param; update() is synchronous and reads it
// immediately, so one shared object is enough and SpriteMesh stays field-free.
const sizeScratch = { w: 0, h: 0 };

/**
 * A quad textured with one sprite from `game.sprites`, sized to the sprite's
 * pixel size unless `width`/`height` override it. Tied to the sprite by id, the
 * renderer resolves id -> texture+quad at draw time; {@link update} (called by
 * the renderer on every draw) refreshes the size and texture. Draws nothing
 * while the sprite is unregistered.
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
        /** Sprite to texture with, by id. */
        public sprite: SpriteID,
        mod: RenderModifiers = {},
    ) {
        super(format, [{}, {}, {}, {}] as never, [], mod);
    }

    override update(renderer: Renderer) {
        if (!renderer.spriteSize(this.sprite, sizeScratch)) {
            this.indices.length = 0;
            this.mod.tex = undefined;
            return;
        }
        this.mod.tex = this.sprite;
        const { w, h } = findGivenSize(sizeScratch, this.width, this.height);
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

const findGivenSize = (
    natural: { w: number; h: number },
    specifiedWidth: number,
    specifiedHeight: number,
) => {
    if (specifiedWidth && specifiedHeight) {
        natural.w = specifiedWidth;
        natural.h = specifiedHeight;
    } else if (specifiedHeight) {
        natural.w *= specifiedHeight / natural.h;
        natural.h = specifiedHeight;
    } else if (specifiedWidth) {
        natural.h *= specifiedWidth / natural.w;
        natural.h = specifiedWidth;
    }
    return natural;
};
