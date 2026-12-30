import { cos, PI, sin, TAU } from "@r47onfire/game-math";
import { floor, pow, sqrt } from "lib0/math";

/**
 * A function that takes a time value in `[0, 1]`, and returns a new time value
 * (potentially outside of `[0, 1]`).
 */
export type EaseFunc = (t: number) => number;

// https://easings.net/
const c1 = 1.70158;
const c2 = c1 * 1.525;
const c3 = c1 + 1;
const c4 = TAU / 3;
const c5 = TAU / 4.5;

export const easings = {
    none: () => 0,
    linear: (x) => x,
    easeInSine: (x) => 1 - cos((x * PI) / 2),
    easeOutSine: (x) => sin((x * PI) / 2),
    easeInOutSine: (x) => -(cos(PI * x) - 1) / 2,
    easeInQuad: (x) => x * x,
    easeOutQuad: (x) => 1 - (1 - x) * (1 - x),
    easeInOutQuad: (x) => (x < 0.5 ? 2 * x * x : 1 - pow(-2 * x + 2, 2) / 2),
    easeInCubic: (x) => x * x * x,
    easeOutCubic: (x) => 1 - pow(1 - x, 3),
    easeInOutCubic: (x) =>
        x < 0.5 ? 4 * x * x * x : 1 - pow(-2 * x + 2, 3) / 2,
    easeInQuart: (x) => x * x * x * x,
    easeOutQuart: (x) => 1 - pow(1 - x, 4),
    easeInOutQuart: (x) =>
        x < 0.5 ? 8 * pow(x, 4) : 1 - pow(-2 * x + 2, 4) / 2,
    easeInQuint: (x) => pow(x, 5),
    easeOutQuint: (x) => 1 - pow(1 - x, 5),
    easeInOutQuint: (x) =>
        x < 0.5 ? 16 * pow(x, 5) : 1 - pow(-2 * x + 2, 5) / 2,
    easeInExpo: (x) => (x === 0 ? 0 : pow(2, 10 * x - 10)),
    easeOutExpo: (x) => (x === 1 ? 1 : 1 - pow(2, -10 * x)),
    easeInOutExpo: (x) =>
        x === 0
            ? 0
            : x === 1
              ? 1
              : x < 0.5
                ? pow(2, 20 * x - 10) / 2
                : (2 - pow(2, -20 * x + 10)) / 2,
    easeInCirc: (x) => 1 - sqrt(1 - pow(x, 2)),
    easeOutCirc: (x) => sqrt(1 - pow(x - 1, 2)),
    easeInOutCirc: (x) =>
        x < 0.5
            ? (1 - sqrt(1 - pow(2 * x, 2))) / 2
            : (sqrt(1 - pow(-2 * x + 2, 2)) + 1) / 2,
    easeInBack: (x) => c3 * x * x * x - c1 * x * x,
    easeOutBack: (x) => 1 + c3 * pow(x - 1, 3) + c1 * pow(x - 1, 2),
    easeInOutBack: (x) =>
        x < 0.5
            ? (pow(2 * x, 2) * ((c2 + 1) * 2 * x - c2)) / 2
            : (pow(2 * x - 2, 2) * ((c2 + 1) * (x * 2 - 2) + c2) + 2) / 2,
    easeInElastic: (x) =>
        x === 0
            ? 0
            : x === 1
              ? 1
              : -pow(2, 10 * x - 10) * sin((x * 10 - 43 / 4) * c4),
    easeOutElastic: (x) =>
        x === 0
            ? 0
            : x === 1
              ? 1
              : pow(2, -10 * x) * sin((x * 10 - 3 / 4) * c4) + 1,
    easeInOutElastic: (x) =>
        x === 0
            ? 0
            : x === 1
              ? 1
              : x < 0.5
                ? -(pow(2, 20 * x - 10) * sin((20 * x - 89 / 8) * c5)) / 2
                : (pow(2, -20 * x + 10) * sin((20 * x - 89 / 8) * c5)) / 2 + 1,

    easeInBounce: (x): number => 1 - easings.easeOutBounce(1 - x),
    easeOutBounce: (x) => {
        const d1 = 11 / 4;
        const n1 = d1 * d1;
        if (x < 1 / d1) {
            return n1 * x * x;
        } else if (x < 2 / d1) {
            return n1 * (x -= 1.5 / d1) * x + 3 / 4;
        } else if (x < 2.5 / d1) {
            return n1 * (x -= 2.25 / d1) * x + 15 / 16;
        } else {
            return n1 * (x -= 2.625 / d1) * x + 63 / 64;
        }
    },
    easeInOutBounce: (x): number => {
        return x < 0.5
            ? (1 - easings.easeOutBounce(1 - 2 * x)) / 2
            : (1 + easings.easeOutBounce(2 * x - 1)) / 2;
    },
} satisfies Record<string, EaseFunc>;

/** The list of easing functions available. */
export type EaseFuncName = keyof typeof easings;

export type StepPosition = "start" | "end" | "none" | "both";

export const easingSteps = (
    steps: number,
    position: StepPosition = "end",
): EaseFunc => {
    const jumpStart = position === "start" || position === "both";
    const jumpEnd = position === "end" || position === "both";
    const dx = 1 / steps;
    const dy = 1 / (steps + (jumpEnd ? 1 : 0));
    const startY = jumpStart ? dy : 0;
    return (x) => startY + floor(x / dx) * dy;
};
