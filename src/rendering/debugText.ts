import { Vec2 } from "@r47onfire/game-math";
import { max } from "lib0/math";
import type { DrawOpt, Renderer } from "./Renderer";

/**
 * Debug vector text: single-stroke ASCII glyphs drawn as paths with drawLines,
 * no texture packer or font asset needed. Glyphs live on a 12x18 grid (y down,
 * baseline at 18, cap height 0; coordinates are base36); each glyph is a list
 * of polylines, encoded "xyxyxy;xyxyxy".
 */
const GLYPHS: Record<string, Vec2[][]> = Object.fromEntries(
    Object.entries({
        " ": "",
        "!": "606c;6g7h6i5h6g",
        '"': "3036;9096",
        "#": "303i;909i;06c6;0ccc",
        $: "606i;b381411316489abcbf8h4h1f",
        "%": "1ib0;0060660600;6cccci6i6c",
        "&": "ci39254180a2962c3g7icc",
        "'": "6066",
        "(": "90363c9i",
        ")": "30969c3i",
        "*": "636f;06cc;c60c",
        "+": "636f;09c9",
        ",": "6f3i",
        "-": "09c9",
        ".": "6g7h6i5h6g",
        "/": "0ic0",
        0: "3090c3cf9i3i0f0330;0ic0",
        1: "33606i;3i9i",
        2: "033090c3c60ici",
        3: "00c069c9cf9i0i",
        4: "9i900ccc",
        5: "c0000999cccf9i0i",
        6: "c39030030f3i9icfcb99390b",
        7: "00c06i",
        8: "3090c3c60c0f3i9icfcc060330",
        9: "0f3i9icfc3903003073999c7",
        ":": "6475665564;6d7e6f5e6d",
        ";": "6475665564;7d5i",
        "<": "c309cf",
        "=": "06c6;0ccc",
        ">": "03c90f",
        "?": "133170a1c3c67b6e;6g7h6i5h6g",
        "@": "cf9i3i0f033090c3cc9e6d5a6695b7bc;bccf",
        A: "0i60ci;3c9c",
        B: "0i0090c39909;99cc9i0i",
        C: "c39030030f3i9icf",
        D: "0i0090c3cf9i0i",
        E: "c0000ici;0999",
        F: "c0000i;0999",
        G: "c39030030f3i9icfc969",
        H: "000i;c0ci;09c9",
        I: "606i;00c0;0ici",
        J: "c0cf9i3i0f",
        K: "000i;c009ci",
        L: "000ici",
        M: "0i0069c0ci",
        N: "0i00cic0",
        O: "3090c3cf9i3i0f0330",
        P: "0i0090c3c69909",
        Q: "3090c3cf9i3i0f0330;6cci",
        R: "0i0090c3c69909;69ci",
        S: "c390300306cccf9i3i0f",
        T: "00c0;606i",
        U: "000f3i9icfc0",
        V: "006ic0",
        W: "003i699ic0",
        X: "00ci;c00i",
        Y: "0069c0;696i",
        Z: "00c00ici",
        "[": "90303i9i",
        "\\": "00ci",
        "]": "30909i3i",
        "^": "366096",
        _: "0ici",
        "`": "6036",
        a: "c6ci;c936090f3icf",
        b: "000i;0996c9cf9i0i",
        c: "c99636090f3i9icf",
        d: "c0ci;c936090f3ici",
        e: "0cccc99636090f3i9icf",
        f: "90606i;0696",
        g: "c6cl9o3o0l;c936090f3icf",
        h: "000i;0996c9ci",
        i: "666i;6172635261",
        j: "969l7o3o1l;91a2938291",
        k: "000i;c60cci",
        l: "606i",
        m: "0i06;09666i;69c6ci",
        n: "0i06;0996c9ci",
        o: "3696c9cf9i3i0f0936",
        p: "0o06;0996c9cf9i0i",
        q: "coc6;c936090f3ici",
        r: "0i06;0996c9",
        s: "c9963609cf9i3i0f",
        t: "606f9i;06c6",
        u: "060f3i9icfc6",
        v: "066ic6",
        w: "063i699ic6",
        x: "06ci;c60i",
        y: "066fc6;6f3o",
        z: "06c60ici",
        "{": "906366396c6f9i",
        "|": "606i",
        "}": "306366996c6f3i",
        "~": "09369cc9",
    }).map(([ch, path]) => [
        ch,
        path
            .split(";")
            .map((p) => [
                ...p
                    .matchAll(/../g)
                    .map(
                        ([[x, y]]) =>
                            new Vec2(parseInt(x!, 36), parseInt(y!, 36)),
                    ),
            ]),
    ]),
);

export interface DrawDebugTextOpt extends DrawOpt {
    text: string;
    /** Cap height in pixels. Default 12. */
    size?: number;
    /** Line width. Default 1. */
    width?: number;
}

const scratch: Vec2[] = [];

/** Width in pixels of debug text at a cap height. */
export function debugTextWidth(text: string, size = 12): number {
    return (
        text.split("\n").reduce((a, b) => max(a, b.length), 0) * size * (5 / 6)
    );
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
    const scale = size / 18;
    const advance = 15 * scale;
    let cx = 0;
    let cy = 0;
    for (const ch of opt.text) {
        if (ch === "\n") {
            cx = 0;
            cy += 24 * scale;
            continue;
        }
        for (const stroke of GLYPHS[ch] ?? GLYPHS["?"]!) {
            let n = 0;
            for (const p of stroke) {
                const point = (scratch[n] ??= new Vec2());
                point.x = cx + p.x * scale;
                point.y = cy + p.y * scale;
                n++;
            }
            const { text: _text, size: _size, anchor: _anchor, ...rest } = opt;
            renderer.drawLines({
                ...rest,
                pts: scratch.slice(0, n),
                width: opt.width ?? 1,
            });
        }
        cx += advance;
    }
}
