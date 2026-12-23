import { Vec2 } from "@r47onfire/game-math";
import NEWSTROKE from "./newstroke_ascii.json";
import SULFATE from "./sulfate_ascii.json";
import type { DrawOpt, Renderer } from "./Renderer";

const FONT = SULFATE;
const CAP_TOP = FONT.baseline - FONT.capHeight;

interface Glyph {
    advance: number;
    strokes: Vec2[][];
}
const glyphCache = new Map<string, Glyph>();
function glyph(ch: string): Glyph {
    let result = glyphCache.get(ch);
    if (!result) {
        const data =
            FONT.chars[ch as keyof typeof FONT.chars] ?? FONT.chars["?"];
        const left = data.charCodeAt(0) - 82;
        const right = data.charCodeAt(1) - 82;
        result = {
            advance: right - left,
            strokes: data
                .slice(2)
                .split(" R")
                .filter(Boolean)
                .map((stroke) => {
                    const pts: Vec2[] = [];
                    for (let i = 0; i + 1 < stroke.length; i += 2)
                        pts.push(
                            new Vec2(
                                stroke.charCodeAt(i) - 82 - left,
                                stroke.charCodeAt(i + 1) - 82 - CAP_TOP,
                            ),
                        );
                    return pts;
                }),
        };
        glyphCache.set(ch, result);
    }
    return result;
}

export interface DrawDebugTextOpt extends DrawOpt {
    text: string;
    /** Cap height in pixels. Default 12. */
    size?: number;
    /** Line width. Default 1. */
    width?: number;
}

/** Width in pixels of debug text at a cap height. */
export function debugTextWidth(text: string, size = 12): number {
    let width = 0;
    for (const ch of text) width += glyph(ch).advance;
    return width * (size / FONT.capHeight);
}

/**
 * Draw ASCII text as vector strokes. Unknown characters draw as "?". Newlines
 * advance a line. Anchor/pos/color etc. behave as drawLines.
 */
export function drawDebugChar(
    renderer: Renderer,
    ch: string,
    opt: DrawDebugTextOpt,
): number {
    drawDebugText(renderer, { ...opt, text: ch });
    return debugTextWidth(ch, opt.size ?? 12);
}

export function drawDebugText(renderer: Renderer, opt: DrawDebugTextOpt): void {
    const size = opt.size ?? 12;
    const scale = size / FONT.capHeight;

    let cx = 0;
    let cy = 0;
    const { text: _text, size: _size, anchor: _anchor, ...rest } = opt;
    for (const ch of opt.text) {
        if (ch === "\n") {
            cx = 0;
            cy += FONT.lineHeight * scale;
            continue;
        }
        const g = glyph(ch);
        for (const stroke of g.strokes) {
            // Fresh points per stroke: the renderer batches meshes by
            // reference, so reused scratch points would mutate queued
            // strokes before they draw.
            renderer.drawLines({
                ...rest,
                pts: stroke.map(
                    (p) => new Vec2(cx + p.x * scale, cy + p.y * scale),
                ),
                width: opt.width ?? 1,
                join: "none",
            });
        }
        cx += g.advance * scale;
    }
}
