import { Color } from "@r47onfire/game-math";
import { InternalTexture } from "./Renderer";
import { BlendMode, Uniforms } from "./Shader";
import { SpriteID } from "./Sprite";

export interface RenderModifiers {
    /** Sprite id in `game.sprites` to texture with. */
    tex?: SpriteID | InternalTexture;
    /** Default is WHITE */
    color?: Color;
    /** Default is 1 */
    opacity?: number;
    shader?: string;
    uniforms?: Uniforms;
    blend?: BlendMode;
    fixed?: boolean;
}
