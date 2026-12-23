import {
    Circle,
    Color,
    Ellipse,
    Line,
    Point,
    Polygon,
    Rect,
    Vec2,
} from "@r47onfire/game-math";
import { describe, expect, test } from "bun:test";
import { parseId } from "../src/registry/Id";
import { parseBBCodeText } from "../src/rendering/bbcode";
import {
    CircleMesh,
    EllipseMesh,
    LineMesh,
    PointMesh,
    PolygonMesh,
    PolylineMesh,
    RectMesh,
    SpriteMesh,
} from "../src/rendering/meshes";
import { Mesh } from "../src/rendering/meshes/Mesh";
import { glyphSpriteId } from "../src/rendering/Sprite";

const FORMAT = [] as never;

function triangleAreaSum(mesh: Mesh<any>): number {
    let area = 0;
    const v = mesh.vertices as { x: number; y: number }[];
    for (let i = 0; i < mesh.indices.length; i += 3) {
        const a = v[mesh.indices[i]!]!,
            b = v[mesh.indices[i + 1]!]!,
            c = v[mesh.indices[i + 2]!]!;
        area += Math.abs(
            ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2,
        );
    }
    return area;
}

describe("shape meshes", () => {
    test("RectMesh fills and outlines its rect", () => {
        const mesh = new RectMesh(FORMAT, new Rect(new Vec2(10, 20), 100, 50));
        mesh.update();
        expect(triangleAreaSum(mesh)).toBe(5000);

        mesh.fill = false;
        mesh.outline = { width: 2, color: new Color(255, 0, 0) };
        mesh.update();
        // Outline only: closed strip around the rect, all RED.
        expect(mesh.indices.length).toBeGreaterThan(0);
        for (const v of mesh.vertices as { r?: number }[])
            expect(v.r).toBe(255);
    });

    test("CircleMesh fan approximates the disc and follows mutation", () => {
        const circle = new Circle(new Vec2(), 10);
        const mesh = new CircleMesh(FORMAT, circle);
        mesh.segments = 64;
        mesh.update();
        expect(triangleAreaSum(mesh)).toBeCloseTo(Math.PI * 100, -1);
        circle.radius = 20;
        mesh.update();
        expect(triangleAreaSum(mesh)).toBeCloseTo(Math.PI * 400, -1);
    });

    test("EllipseMesh honoring angle keeps area", () => {
        const mesh = new EllipseMesh(
            FORMAT,
            new Ellipse(new Vec2(), 20, 10, 45),
        );
        mesh.segments = 64;
        mesh.update();
        expect(triangleAreaSum(mesh)).toBeCloseTo(Math.PI * 200, -1);
    });

    test("PolygonMesh triangulates a concave polygon", () => {
        // Arrow/chevron: 100x100 square minus a triangular notch of area 3000.
        const mesh = new PolygonMesh(
            FORMAT,
            new Polygon([
                new Vec2(0, 0),
                new Vec2(100, 0),
                new Vec2(100, 100),
                new Vec2(50, 40),
                new Vec2(0, 100),
            ]),
        );
        mesh.update();
        expect(mesh.indices.length).toBe(9);
        expect(triangleAreaSum(mesh)).toBe(7000);
    });

    test("LineMesh draws a quad of the given width", () => {
        const mesh = new LineMesh(
            FORMAT,
            new Line(new Vec2(0, 0), new Vec2(100, 0)),
        );
        mesh.width = 4;
        mesh.update();
        // Quad plus a round cap semicircle at each end (r=2).
        expect(triangleAreaSum(mesh)).toBeCloseTo(413.6, 1);
    });

    test("PointMesh draws a disc", () => {
        const mesh = new PointMesh(FORMAT, new Point(new Vec2(5, 5)));
        mesh.radius = 3;
        mesh.segments = 32;
        mesh.update();
        expect(triangleAreaSum(mesh)).toBeCloseTo(Math.PI * 9, 0);
    });

    test("PolylineMesh joins segments", () => {
        const mesh = new PolylineMesh(FORMAT, [
            new Vec2(0, 0),
            new Vec2(100, 0),
            new Vec2(100, 100),
        ]);
        mesh.width = 2;
        mesh.cap = "butt";
        mesh.update();
        // Two 100x2 segments, no overlap at the joint (the old disc
        // joints double-drew translucent lines): Kaplay's round join
        // sweeps from the inner intersection, area just under 400.
        expect(triangleAreaSum(mesh)).toBeCloseTo(399.13, 1);

        mesh.join = "bevel";
        mesh.update();
        expect(triangleAreaSum(mesh)).toBeCloseTo(399.5, 1);

        mesh.join = "miter";
        mesh.update();
        expect(triangleAreaSum(mesh)).toBeCloseTo(400, 1);
    });

    test("PolylineMesh caps", () => {
        const mesh = new PolylineMesh(FORMAT, [
            new Vec2(0, 0),
            new Vec2(100, 0),
        ]);
        mesh.width = 2;
        mesh.cap = "butt";
        mesh.update();
        expect(triangleAreaSum(mesh)).toBeCloseTo(200, 1);

        mesh.cap = "square";
        mesh.update();
        expect(triangleAreaSum(mesh)).toBeCloseTo(204, 1);
    });
});

describe("SpriteMesh", () => {
    test("sizes from the sprite id via the renderer", () => {
        const mesh = new SpriteMesh(FORMAT, "test:bean");
        let size: { w: number; h: number } | undefined;
        const renderer = {
            spriteSize: (_id: never, out: { w: number; h: number }) => {
                if (!size) return false;
                out.w = size.w;
                out.h = size.h;
                return true;
            },
        } as never;

        // Fresh mesh and unregisteRED sprite both draw nothing.
        expect(mesh.indices.length).toBe(0);
        mesh.update(renderer);
        expect(mesh.indices.length).toBe(0);
        expect(mesh.mod.tex).toBeUndefined();

        size = { w: 64, h: 64 };
        mesh.update(renderer);
        expect(mesh.mod.tex).toBe("test:bean");
        expect(mesh.indices).toEqual([0, 1, 3, 1, 2, 3]);
        expect(mesh.vertices[2]).toMatchObject({ x: 64, y: 64, u: 1, v: 1 });

        // Repack: same id, new size.
        size = { w: 128, h: 128 };
        mesh.update(renderer);
        expect(mesh.vertices[2]).toMatchObject({ x: 128, y: 128 });

        // Explicit size wins over the sprite's.
        mesh.width = 10;
        mesh.height = 20;
        mesh.flipX = true;
        mesh.update(renderer);
        expect(mesh.vertices[0]).toMatchObject({ x: 0, y: 0, u: 1, v: 0 });
        expect(mesh.vertices[2]).toMatchObject({ x: 10, y: 20, u: 0, v: 1 });

        // Unregistering clears the texture as well as the indices.
        size = undefined;
        mesh.update(renderer);
        expect(mesh.indices.length).toBe(0);
        expect(mesh.mod.tex).toBeUndefined();
    });
});

describe("font glyph sprites", () => {
    test("glyph key is <font id>/<codepoint> and a valid id", () => {
        const id = glyphSpriteId("aelith:main", 65);
        expect(id).toBe("aelith:main/65" as never);
        expect(parseId(id)).toEqual(["aelith", "main/65"]);
    });
});

describe("debug vector text", () => {
    test("every printable ASCII character draws strokes", async () => {
        const { drawDebugText, debugTextWidth } =
            await import("../src/rendering/debugText");
        let calls = 0;
        const renderer = {
            drawLines: (opt: { pts: unknown[] }) => {
                calls++;
                expect(opt.pts.length).toBeGreaterThanOrEqual(2);
            },
        } as never;
        for (let code = 33; code < 127; code++) {
            calls = 0;
            drawDebugText(renderer, { text: String.fromCharCode(code) });
            expect(calls).toBeGreaterThan(0);
        }
        expect(debugTextWidth("hello", 21)).toBeGreaterThan(0);
    });
});

describe("zero-length lines", () => {
    test("every degenerate spelling draws exactly one disc", () => {
        const oneDisc = 11.31; // octagon, r=2
        for (const pts of [
            [new Vec2(0, 0)],
            [new Vec2(0, 0), new Vec2(0, 0)],
            [new Vec2(0, 0), new Vec2(0, 0), new Vec2(0, 0)],
        ]) {
            const mesh = new PolylineMesh(FORMAT, pts);
            mesh.width = 4;
            mesh.update();
            expect(triangleAreaSum(mesh)).toBeCloseTo(oneDisc, 1);
        }
    });
});

describe("bbcode", () => {
    test("parses tags, params, nesting and escapes", async () => {
        const info = parseBBCodeText("a[RED]b[big=2]c[/big]d[/RED]e\\[f");
        expect(info.text).toBe("abcde[f");
        expect(info.styleMap[1]).toEqual([["RED", undefined]]);
        expect(info.styleMap[2]).toEqual([
            ["RED", undefined],
            ["big", "2"],
        ]);
        expect(info.styleMap[3]).toEqual([["RED", undefined]]);
        expect(info.styleMap[4]).toBeUndefined();
        expect(() => parseBBCodeText("[RED]x")).toThrow("unclosed");
        expect(() => parseBBCodeText("[/RED]")).toThrow("stray");
        expect(() => parseBBCodeText("[a]x[/b]")).toThrow("mismatched");
    });
});
