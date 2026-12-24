import type { DrawOpt, Renderer } from "./Renderer";
import { debugTextWidth, drawDebugChar } from "./debugText";
import type { Id } from "../registry";
import { SpriteID } from "./Sprite";

export interface DrawTextOpt extends DrawOpt {
    text: string;
    /** Cap height in pixels. Default 12. */
    size?: number;
}

/**
 * How a font kind measures and draws text. Formats live in a map on the
 * Renderer.
 */
export interface FontFormat<F extends Font = Font> {
    readonly kind: F["kind"];
    /** Advance width of one character at a cap height. */
    measure(font: F, ch: string, size: number): number;
    /** Draw one character; returns its advance width. */
    draw(renderer: Renderer, font: F, ch: string, opt: DrawTextOpt): number;
}

/** Built-in single-stroke vector font; needs no font asset. */
export const vectorFontFormat: FontFormat<{ kind: "vector" }> = {
    kind: "vector",
    measure: (_font, ch, size) => debugTextWidth(ch, size),
    draw: (renderer, _font, ch, opt) => drawDebugChar(renderer, ch, opt),
};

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
 * `aelith:main`, character 'A' -> `aelith:main/65`.
 */
export const glyphSpriteId = (font: FontID, codepoint: number): SpriteID =>
    `${font}/${codepoint}` as SpriteID;
