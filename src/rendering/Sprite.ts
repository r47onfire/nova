import { Quad } from "@r47onfire/game-math";
import type { Id } from "../registry/Id";
import { Texture } from "./Texture";

/**
 * Id of a sprite in the game's sprite registry (`game.sprites`,
 * `${gameId}:sprite`).
 */
export type SpriteID = Id<"nova:sprite">;

/** Id of a font in the game's font registry (`game.fonts`, `${gameId}:font`). */
export type FontID = Id<"nova:font">;

/**
 * One packed image: a sub-rectangle (`quad`, in UV space) of a texture.
 * Registered in `game.sprites` by the texture packer; a repack replaces the
 * entry (or mutates the quad), and anything holding the id or a holder sees the
 * new location.
 */
export interface Sprite {
    tex: Texture;
    quad: Quad;
}

/** Pixel width of a sprite. */
export function spriteWidth(sprite: Sprite): number {
    return sprite.quad.w * sprite.tex.width;
}

/** Pixel height of a sprite. */
export function spriteHeight(sprite: Sprite): number {
    return sprite.quad.h * sprite.tex.height;
}

/**
 * A font. Its glyphs are ordinary sprites in `game.sprites`, keyed `<font
 * id>/<unicode codepoint>` (see {@link glyphSpriteId}), packed by the texture
 * packer like any other sprite.
 */
export interface Font {
    /** Pixel size the glyphs were packed at. */
    size: number;
}

/**
 * Sprite id of one glyph of a font: `<font id>/<unicode codepoint>`, e.g. font
 * `aelith:main`, codepoint 65 -> `aelith:main/65`.
 */
export function glyphSpriteId(font: FontID, codepoint: number): SpriteID {
    return `${font}/${codepoint}` as SpriteID;
}
