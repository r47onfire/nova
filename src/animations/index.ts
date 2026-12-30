import { last } from "lib0/array";
import { id } from "lib0/function";
import { EaseFunc } from "./easings";

/**
 * Function that should mix the values together according to the weights
 * (caution: the weights may be all-zero!) and applies any smoothing and then
 * writes the value to the object. It should not apply any base-offset as the
 * individual channels' applyOrigins will have done that already.
 */
export type SetterMixer<O, K extends keyof O> = (
    obj: O,
    values: [value: O[K], weight: number][],
    key: K,
) => void;

export class Animator<O, N> {
    constructor(
        public animations: Anim<O, N>[],
        public setters: Partial<{ [K in keyof O]: SetterMixer<O, K> }>,
        public defaultSetter: SetterMixer<O, keyof O>,
    ) {}
    #getAnim(name: N) {
        const anim = this.animations.find((a) => a.name === name);
        if (!anim) {
            throw new Error("No animation named " + String(name));
        }
        return anim;
    }
    play(name: N) {
        const animation = this.#getAnim(name);
        animation.play();
        for (let s of animation.stops) {
            this.stop(s);
        }
    }
    pause(name: N) {
        this.#getAnim(name).pause();
    }
    unpause(name: N) {
        this.#getAnim(name).unpause();
    }
    stop(name: N) {
        this.#getAnim(name).stop();
    }
    stopAll() {
        // TODO: how to return everything to the base value now that nothing is driving it?
        for (let anim of this.animations) {
            anim.stop();
        }
    }
    update(object: O, dt: number) {
        const byKey = new Map<keyof O, [value: O[keyof O], weight: number][]>();
        const animations = this.animations;
        const shadowed = new Set(
            animations.flatMap((a) =>
                a.state !== AnimState.STOPPED ? a.shadows : [],
            ),
        );
        for (let i = 0; i < animations.length; i++) {
            const animation = animations[i]!;
            // TODO: if animation is done but sticky, and another animation is driving the value with a nonzero weight, stop this animation now
            if (shadowed.has(animation.name)) continue;
            const results = animation.update(dt);
            for (let j = 0; j < results.length; j++) {
                const { 0: key, 1: value, 2: weight } = results[j]!;
                byKey.getOrInsertComputed(key, newBucket).push([value, weight]);
            }
        }
        for (const { 0: key, 1: values } of byKey) {
            (this.setters[key] ?? this.defaultSetter)(object, values, key);
        }
    }
}

export interface AnimOpt<N> {
    sticky?: boolean;
    shadows?: N[];
    stops?: N[];
}

enum AnimState {
    STOPPED,
    RUNNING,
    PAUSED,
    FINISHED_STICKY, // TODO: use this
}

export class Anim<O, N> {
    time = 0;
    state = AnimState.STOPPED;
    sticky: boolean;
    shadows: N[];
    stops: N[];
    constructor(
        public name: N,
        public channels: AnimChannel<O, keyof O>[] = [],
        public opt: AnimOpt<N> = {},
    ) {
        this.sticky = opt.sticky ?? false;
        this.shadows = opt.shadows ?? [];
        this.stops = opt.stops ?? [];
    }
    play() {
        this.state = AnimState.RUNNING;
        this.time = 0;
    }
    stop() {
        this.state = AnimState.STOPPED;
    }
    pause() {
        if (this.state === AnimState.RUNNING) this.state = AnimState.PAUSED;
    }
    unpause() {
        if (this.state === AnimState.PAUSED) this.state = AnimState.RUNNING;
    }
    update(dt: number): CalcResult<O, keyof O>[] {
        if (this.state === AnimState.STOPPED) return [];
        const t = this.time;
        const out: CalcResult<O, keyof O>[] = [];
        const channels = this.channels;
        const len = channels.length;
        let done = true;
        for (let i = 0; i < len; i++) {
            const channel = channels[i]!;
            const { 0: done2, 1: values } = channel.calc(t);
            done &&= done2;
            out.push(...values);
        }
        if (done) {
            if (!this.sticky) {
                this.stop();
                return [];
            }
            for (let i = 0; i < len; i++) {
                out[i]![2] = 0;
            }
        } else if (this.state === AnimState.RUNNING) {
            this.time += dt;
        }
        return out;
    }
}

type CalcResult<O, N extends keyof O> = [
    target: N,
    value: O[N],
    weight: number,
];

type TimeDirection =
    /* Animate forward */
    | "forward"
    /* Animate in reverse */
    | "reverse"
    /* Alternate animating forward and reverse */
    | "pingpong";

export type Interpolator<T> = (a: T, b: T, t: number) => T;

export interface AnimChannelOpt<T> {
    /** Loops, Default is undefined aka infinite */
    loops?: number;
    /** Behavior when reaching the end of the animation. Default is forward. */
    direction?: TimeDirection;
    /** Interpolation function. Default is linear interpolation. */
    interpolator: Interpolator<T>;
    /**
     * Timestamps in percent for the given keys, if omitted, keys are equally
     * spaced.
     */
    timing?: number[];
    /** Easings for the given keys, if omitted, easing is used. */
    easings?: EaseFunc[];
    weight?: number;
}

export interface Keyframe<T> {
    /** In seconds */
    duration: number;
    /**
     * If a function, it gets called to re-roll the value every time the
     * animation loops
     */
    value: T | (() => T);
    /**
     * The current keyframe value on this loop. Will be overwritten by
     * {@link value} every time
     */
    x: T;
    easing?: EaseFunc;
}

export class AnimChannel<O, N extends keyof O> {
    loops: number;
    direction: TimeDirection;
    interpolator: Interpolator<O[N]>;
    /** TOTAL duration, computed from keyframes. */
    duration!: number;
    weight: number;
    constructor(
        public target: N,
        public keyframes: Keyframe<O[N]>[],
        opt: AnimChannelOpt<O[N]>,
        /** Should add or multiply in the origin value if in relative mode. */
        public applyOrigin: (relative: O[N]) => O[N] = id,
    ) {
        this.direction = opt.direction ?? "forward";
        this.loops = opt.loops ?? Infinity;
        this.interpolator = opt.interpolator;
        this.weight = opt.weight ?? 1;
        this.calcTables();
    }
    /**
     * Hook to calculate the duration and other lookup tables used to perform
     * the interpolation
     */
    protected calcTables() {
        this.duration = this.keyframes.reduce(
            (a, { duration }) => a + duration,
            0,
        );
    }

    calc(t: number): [done: boolean, results: CalcResult<O, keyof O>[]] {
        const { 0: k1, 1: k2, 2: rt, 3: done } = this.getKeyframe(t);
        const e = k1.easing ?? id;
        return [
            done,
            [
                [
                    this.target,
                    this.applyOrigin(
                        rt === 0 ? k1.x : this.interpolator(k1.x, k2.x, e(rt)),
                    ),
                    this.weight,
                ],
            ],
        ];
    }

    protected getKeyframe(
        t: number,
    ): [
        a: Keyframe<O[N]>,
        b: Keyframe<O[N]>,
        relativeT: number,
        finished: boolean,
    ] {
        const { keyframes, duration, loops, direction } = this;
        const count = keyframes.length;
        // Check how many loops we've made
        const loopCount = t / duration;
        if (loopCount < loops) {
            // Split looped and actual time
            let p = t - Math.trunc(loopCount) * duration;
            // Reverse if needed
            if (
                direction == "reverse" ||
                (direction == "pingpong" && loopCount & 1)
            )
                p = duration - p;
            for (let i = 0, j = 1; i < count; i++, j++) {
                // TODO: verify this behaves sanely at endpoints
                const k = keyframes[i]!;
                const d = k.duration;
                if (p < d) {
                    return [
                        k,
                        keyframes[
                            j === count ? (loopCount + 1 === loops ? i : 0) : j
                        ]!,
                        p / d,
                        false,
                    ];
                }
                p -= d;
            }
        }
        return [last(keyframes), last(keyframes), 0, true];
    }
}

const newBucket = <T>() => [] as T[];

// TODO: shorthand for real scalar, index, and vec2 properties (also with followMotion: get spline curve evaluation stuff from KAPLAY and put it in game-math)
// TODO: helpers to create the applyOrigins and SetterMixers
