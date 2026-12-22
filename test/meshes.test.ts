import {
    Circle,
    Color,
    Ellipse,
    Line,
    Point,
    Polygon,
    Quad,
    Rect,
    Vec2,
} from "@r47onfire/game-math";
import { describe, expect, test } from "bun:test";
import { Registry } from "../src/registry";
import { parseId } from "../src/registry/Id";
import { Mesh } from "../src/rendering/meshes/Mesh";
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
import { glyphSpriteId, Sprite } from "../src/rendering/Sprite";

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
        // Outline only: 4 segments + 4 disc joints, all red.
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
        expect(triangleAreaSum(mesh)).toBe(400);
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
        mesh.update();
        // Two 100x2 segment quads plus the joint disc.
        expect(triangleAreaSum(mesh)).toBeGreaterThan(400);
    });
});

describe("SpriteMesh", () => {
    test("follows its sprite registration and repacks", () => {
        const sprites = new Registry<Sprite>("test:sprite" as never);
        const mesh = new SpriteMesh(FORMAT, sprites.getDeferred("test:bean"));
        // Unregistered: draws nothing.
        expect(mesh.indices.length).toBe(0);

        const sprite: Sprite = {
            tex: { width: 256, height: 128 } as never,
            quad: new Quad(0, 0, 0.25, 0.5),
        };
        sprites.register("test:bean", sprite);
        mesh.update();
        expect(mesh.mod.tex).toBe("test:bean");
        expect(mesh.indices).toEqual([0, 1, 3, 1, 2, 3]);
        // 0.25 * 256 wide, 0.5 * 128 tall.
        expect(mesh.vertices[2]).toMatchObject({ x: 64, y: 64, u: 1, v: 1 });

        // Repack: same sprite, new quad.
        sprite.quad = new Quad(0.5, 0, 0.5, 1);
        mesh.update();
        expect(mesh.vertices[2]).toMatchObject({ x: 128, y: 128 });

        // Explicit size wins over the sprite's.
        mesh.width = 10;
        mesh.height = 20;
        mesh.flipX = true;
        mesh.update();
        expect(mesh.vertices[0]).toMatchObject({ x: 0, y: 0, u: 1, v: 0 });
        expect(mesh.vertices[2]).toMatchObject({ x: 10, y: 20, u: 0, v: 1 });
    });
});

describe("font glyph sprites", () => {
    test("glyph key is <font id>/<codepoint> and a valid id", () => {
        const id = glyphSpriteId("aelith:main", 65);
        expect(id).toBe("aelith:main/65" as never);
        expect(parseId(id)).toEqual(["aelith", "main/65"]);
    });
});
