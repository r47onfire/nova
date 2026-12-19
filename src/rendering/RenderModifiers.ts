import { Color } from "@r47onfire/game-math";
import { BlendMode, Uniforms } from "./Shader";
import { InternalTexture } from "./Renderer";

export interface RenderModifiers {
    /** Sprite id in `game.sprites` to texture with. */
    tex?: string | InternalTexture;
    /** Default is WHITE */
    color?: Color;
    /** Default is 1 */
    opacity?: number;
    shader?: string;
    uniforms?: Uniforms;
    blend?: BlendMode;
    fixed?: boolean;
}
