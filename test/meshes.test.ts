import { Quad, Vec2 } from "@r47onfire/game-math";
import { describe, expect, test } from "bun:test";
import { Registry } from "../src/registry";
import { parseId } from "../src/registry/Id";
import { PolygonMesh, SpriteMesh } from "../src/rendering/meshes";
import { glyphSpriteId, Sprite } from "../src/rendering/Sprite";

const FORMAT = [] as never;

function triangleAreaSum(mesh: PolygonMesh<any>): number {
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

describe("PolygonMesh", () => {
    test("triangulates a concave polygon", () => {
        // Arrow/chevron: 100x100 square minus a triangular notch of area 3000.
        const mesh = new PolygonMesh(FORMAT, [
            new Vec2(0, 0),
            new Vec2(100, 0),
            new Vec2(100, 100),
            new Vec2(50, 40),
            new Vec2(0, 100),
        ]);
        expect(mesh.indices.length).toBe(9);
        expect(triangleAreaSum(mesh)).toBe(7000);
    });

    test("recomputes indices when points mutate", () => {
        const points = [new Vec2(0, 0), new Vec2(10, 0), new Vec2(0, 10)];
        const mesh = new PolygonMesh(FORMAT, points);
        expect(triangleAreaSum(mesh)).toBe(50);
        points.push(new Vec2(10, 10));
        mesh.update();
        expect(mesh.vertices.length).toBe(4);
        expect(triangleAreaSum(mesh)).toBe(100);
    });
});

describe("SpriteMesh", () => {
    test("follows its sprite registration and repacks", () => {
        const sprites = new Registry<Sprite>("test:sprite" as never);
        const mesh = new SpriteMesh(FORMAT, sprites.holder("test:bean"));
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
