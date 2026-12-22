import { ConfigOption } from "../config/ConfigOption";
import { ButtonCombo } from "./types/bindingTypes";

/** How an action triggers (Controlify gestures). */
export type Gesture =
    "press" | "release" | "tap" | "longPress" | "hold" | "longHold";

/**
 * An input action: a config option whose value is its bindings. Registered
 * globally; screen-scoping is by context -- output is suppressed while none of
 * its contexts are live on the current screen, bindings never move.
 */
export interface InputAction extends ConfigOption<ButtonCombo[]> {
    gesture?: Gesture;
    /** Contexts in which this action is live, e.g. ["game", "menu"]. */
    contexts?: string[];
    /** Output channels, updated by the input manager each frame. */
    pulse: boolean;
    latch: boolean;
    continuous: number;
}

export const makeAction = (
    bindings: ButtonCombo[],
    options: Partial<InputAction> = {},
): InputAction => {
    let value = bindings;
    return {
        default: bindings,
        get: () => value,
        set: (v) => {
            value = v;
        },
        controller: "keybind",
        gesture: "press",
        contexts: [],
        pulse: false,
        latch: false,
        continuous: 0,
        ...options,
    };
};
