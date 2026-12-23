import type { Id } from "../registry/Id";

/** Id of a sprite asset. */
export type SpriteID = Id<"nova:sprite">;

/** Id of a font asset. */
export type FontID = Id<"nova:font">;

/**
 * A font, however it is provided. Text rendering switches on `kind`: bitmap
 * fonts draw glyph sprites, outline fonts rasterize via the browser (FontFace +
 * canvas) into glyph sprites on demand, builtin fonts are a CSS font stack with
 * nothing to load.
 */
export type Font =
    | { kind: "vector" }
    | {
          kind: "bitmap";
          /** Pixel size the glyphs were packed at. */
          size: number;
      }
    | {
          kind: "outline";
          /** Loaded FontFace (ttf/woff/woff2/otf); family is registered. */
          face: FontFace;
          family: string;
      }
    | {
          kind: "builtin";
          /** CSS font-family stack, e.g. "monospace". */
          family: string;
      };

/**
 * Sprite id of one glyph of a bitmap font: `<font id>/<codepoint>`, e.g. font
 * `aelith:main`, codepoint 65 -> `aelith:main/65`.
 */
export function glyphSpriteId(font: FontID, codepoint: number): SpriteID {
    return `${font}/${codepoint}` as SpriteID;
}
