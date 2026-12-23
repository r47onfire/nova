import type { DrawOpt, Renderer } from "./Renderer";
import { debugTextWidth, drawDebugText } from "./debugText";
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
    measure(font: F, text: string, size: number): number;
    draw(renderer: Renderer, font: F, opt: DrawTextOpt): void;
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
    measure: (_font, text, size) => debugTextWidth(text, size),
    draw: (renderer, _font, opt) => drawDebugText(renderer, opt),
};
registerFontFormat(vectorFontFormat);
