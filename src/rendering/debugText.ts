import { Vec2 } from "@r47onfire/game-math";
import { max } from "lib0/math";
import type { DrawOpt, Renderer } from "./Renderer";

/**
 * Debug vector text: single-stroke ASCII glyphs drawn as paths with drawLines,
 * no texture packer or font asset needed. Glyphs live on a 4x6 grid (y down,
 * baseline at 6, cap height 0); each glyph is a list of polylines, encoded
 * "xyxyxy;xyxyxy".
 */
const GLYPHS: Record<string, Vec2[][]> = Object.fromEntries(
    Object.entries({
        " ": "",
        "!": "2024;2626",
        '"': "1012;3032",
        "#": "1016;3036;0242;0444",
        $: "2026;4111020344453606",
        "%": "0640;0020220200;2444462624",
        "&": "4613112031142644",
        "'": "2022",
        "(": "30121436",
        ")": "10323416",
        "*": "2125;0244;4204",
        "+": "2125;0343",
        ",": "2516",
        "-": "0343",
        ".": "2626",
        "/": "0640",
        0: "103041453616050110;0640",
        1: "112026;1636",
        2: "01103041420646",
        3: "00402343453606",
        4: "36300444",
        5: "4000033344453606",
        6: "41200305163645443303",
        7: "004026",
        8: "10304142040516364544020110",
        9: "05264341301001021343",
        ":": "2222;2525",
        ";": "2222;2516",
        "<": "410345",
        "=": "0242;0444",
        ">": "014305",
        "?": "01103041422425;2626",
        "@": "4442311102051646;2232342422",
        A: "062046;1434",
        B: "060030413303;33443606",
        C: "4130100105163645",
        D: "06002042442606",
        E: "40000646;0333",
        F: "400006;0333",
        G: "41301001051636454323",
        H: "0006;4046;0343",
        I: "2026;0040;0646",
        J: "4045361605",
        K: "0006;400346",
        L: "000646",
        M: "0600234046",
        N: "06004640",
        O: "103041453616050110",
        P: "06003041423303",
        Q: "103041453616050110;2446",
        R: "06003041423303;2346",
        S: "41301001024445361605",
        T: "0040;2026",
        U: "000516364540",
        V: "002640",
        W: "0016233640",
        X: "0046;4006",
        Y: "002340;2326",
        Z: "00400646",
        "[": "30101636",
        "\\": "0046",
        "]": "10303616",
        "^": "122032",
        _: "0646",
        "`": "2012",
        a: "4246;431203051645",
        b: "0006;033243453606",
        c: "4332120305163645",
        d: "4046;431203051646",
        e: "04444332120305163645",
        f: "302026;0232",
        g: "4247381807;431203051645",
        h: "0006;03324346",
        i: "2226;2020",
        j: "32372807;3030",
        k: "0006;420446",
        l: "2026",
        m: "0602;032226;234246",
        n: "0602;03324346",
        o: "123243453616050312",
        p: "0802;033243453606",
        q: "4842;431203051646",
        r: "0602;033243",
        s: "4332120345361605",
        t: "202536;0242",
        u: "020516364542;4646",
        v: "022642",
        w: "0216233642",
        x: "0246;4206",
        y: "022542;2518",
        z: "02420646",
        "{": "30212213242536",
        "|": "2026",
        "}": "10212233242516",
        "~": "03123443",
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
export function drawDebugText(renderer: Renderer, opt: DrawDebugTextOpt): void {
    const size = opt.size ?? 12;
    const scale = size / 6;
    const advance = 5 * scale;
    let cx = 0;
    let cy = 0;
    for (const ch of opt.text) {
        if (ch === "\n") {
            cx = 0;
            cy += 8 * scale;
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
            if (n === 1) {
                const point = (scratch[1] ??= new Vec2());
                point.x = scratch[0]!.x;
                point.y = scratch[0]!.y;
                n = 2;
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
