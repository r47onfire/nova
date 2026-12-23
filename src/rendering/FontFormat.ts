import type { DrawOpt, Renderer } from "./Renderer";
import { debugTextWidth, drawDebugChar } from "./debugText";
import type { Font } from "./Sprite";

export interface DrawTextOpt extends DrawOpt {
    text: string;
    /** Cap height in pixels. Default 12. */
    size?: number;
}

/**
 * How a font kind measures and draws text. The vector format works with no
 * assets; raster (texture packer) and SDF/MSDF (plugin) formats register
 * themselves the same way, so text layout and BBcode code only ever talk to
 * this interface.
 */
export interface FontFormat<F extends Font = Font> {
    readonly kind: F["kind"];
    /** Advance width of one character at a cap height. */
    measure(font: F, ch: string, size: number): number;
    /** Draw one character; returns its advance width. */
    draw(renderer: Renderer, font: F, ch: string, opt: DrawTextOpt): number;
}

const formats = new Map<string, FontFormat<any>>();

export function registerFontFormat<F extends Font>(
    format: FontFormat<F>,
): void {
    formats.set(format.kind, format);
}

export function fontFormatFor<F extends Font>(font: F): FontFormat<F> {
    const format = formats.get(font.kind);
    if (!format)
        throw new Error(`no font format registered for kind "${font.kind}"`);
    return format;
}

/** Built-in single-stroke vector font; needs no font asset. */
export const vectorFontFormat: FontFormat<{ kind: "vector" }> = {
    kind: "vector",
    measure: (_font, ch, size) => debugTextWidth(ch, size),
    draw: (renderer, _font, ch, opt) => drawDebugChar(renderer, ch, opt),
};
registerFontFormat(vectorFontFormat);
