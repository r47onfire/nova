import { UniqueTuple } from "@r47onfire/game-math";
import type { Id } from "../../registry/Id";
import type { InputManager } from "../InputManager";
import { GamepadButton, GamepadStick } from "./Gamepad";
import { Key } from "./Keys";
import { MouseButton, MouseInput } from "./Mouse";
import { TouchInput, TouchPosInput } from "./Touch";

/**
 * Id of an input binding (button, stick, or pointer) in one of the input
 * registries on the game's {@link InputManager}. It is a plain registry
 * {@link Id}; the three kinds live in separate registries, so the same id string
 * may name a button and a stick without colliding.
 */
export type InputID = Id<"nova:input">;

export interface VirtualDirectionalInput<TButton> {
    up?: TButton;
    down?: TButton;
    left?: TButton;
    right?: TButton;
}

export interface InputMap {
    keyboard: Key;
    mouse: MouseButton | MouseInput;
    gamepad: GamepadButton | GamepadStick;
    touch: TouchInput | TouchPosInput;
}

export type InputSourceSemanticType = keyof InputMap;

export type Input = InputMap[keyof InputMap];

// Typescript can't handle more than 2 in the unique tuple lmao
export type ButtonCombo =
    Input | UniqueTuple<Input, 2> | [Input, Input, Input, ...Input[]];
