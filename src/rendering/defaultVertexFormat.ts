import { Mat23, Mat23_transformPointV_m, Vec2_set } from "@r47onfire/game-math";
import { SCRATCH_POINT } from "../utils";
import { Vertex, VertexParameter } from "./vertex";

/**
 * The renderer's default vertex format.
 */
export function makeDefaultVertexFormat(getTransform: () => Mat23) {
    return [
        new VertexParameter("a_pos", ["x", "y", "z"] as const, 0, (data) => {
            Vec2_set(SCRATCH_POINT, data[0], data[1]);
            Mat23_transformPointV_m(
                getTransform(),
                SCRATCH_POINT,
                SCRATCH_POINT,
            );
            data[0] = SCRATCH_POINT.x;
            data[1] = SCRATCH_POINT.y;
        }),
        new VertexParameter(
            "a_uv",
            ["u", "v"] as const,
            Infinity, // inf == OOB, for primitives that don't set uv
            (data, _mod, quad) => {
                data[0] = quad.x + data[0] * quad.w;
                data[1] = quad.y + data[1] * quad.h;
            },
        ),
        new VertexParameter(
            "a_color",
            ["r", "g", "b", "a"] as const,
            [255, 255, 255, 1],
            (data, { color, opacity }) => {
                if (color) {
                    // Multiply the two
                    data[0] *= color.r / 255;
                    data[1] *= color.g / 255;
                    data[2] *= color.b / 255;
                }
                // and then normalize to 0-1
                data[0] /= 255;
                data[1] /= 255;
                data[2] /= 255;
                // Opacity is already normalized to 0-1
                if (opacity !== undefined) data[3] *= opacity;
            },
        ),
    ] as const;
}

export type DefaultVertexFormat = ReturnType<typeof makeDefaultVertexFormat>;

export type DefaultVertexFields = {
    [
        K in keyof DefaultVertexFormat
    ]: DefaultVertexFormat[K] extends VertexParameter<infer F> ? F : never;
};

export type DefaultVertex = Vertex<DefaultVertexFields>;
