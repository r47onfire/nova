import {
    Vec2,
    Vec2_add,
    Vec2_clone,
    Vec2_lerp,
    deepEqual,
    lerpNumber,
} from "@r47onfire/game-math";
import { isArray, last } from "lib0/array";
import { id } from "lib0/function";
import { max } from "lib0/math";
import { EaseFunc, easings } from "./easings";

/**
 * ## Animation blending model
 *
 * An Animator drives properties of one object. Each Anim has a fixed,
 * type-parametered list of keys (parallel to its channels), so the Animator
 * always knows every property an animation _could_ drive, even stopped.
 * Anim.update() returns a parallel array of [value, weight] results -- no key
 * per result; result i belongs to keys[i].
 *
 * ## Base values ("realX" vs driven "X")
 *
 * The driven property obj.x is an output. The base value is the value the
 * property has when nothing drives it, and the origin relative channels offset
 * from. The Animator owns the base values:
 *
 * - First time a key is seen, its base is captured from the object (Vec2 and
 *   arrays are cloned, so in-place mixer writes cannot corrupt the base).
 * - Script code that wants to move the base while an animation runs writes
 *   animator.setBase(key, value), or through the proxy from
 *   animator.base(object): base.x = 5. Relative channels pick the new base up
 *   on the next update; absolute channels ignore it until they stop.
 * - Writing obj.x directly while nothing drove x on the previous update is
 *   adopted as the new base on the next update (so teleporting an idle object,
 *   then playing, works). Writing obj.x while it is being driven is overwritten
 *   by the next update -- use setBase/base() for that.
 * - Every update calls the SetterMixer for every could-drive key, with an empty
 *   values array when nothing drives it. Mixers must write the base value in
 *   that case (the bundled mixers do), which is what makes stop() and stopAll()
 *   restore the base instead of freezing the last pose.
 *
 * Time ordering: update(dt) advances running animations first, then poses.
 * play() followed by update(dt) poses at t=dt; update(0) poses at t=0. Paused
 * and finished-sticky animations pose at their frozen time.
 */

/**
 * Function that mixes values according to their weights and writes the result
 * to obj[key]. Called with an empty array when nothing drives the key; then it
 * must write `base`. All-zero weights occurs when the only things driving the
 * value is a finished sticky animation; in that case they get equal weight. It
 * should not apply any base-offset for relative channels: their applyOrigin
 * already received the base.
 */
export type SetterMixer<O, K extends keyof O> = (
    obj: O,
    values: [value: O[K], weight: number][],
    key: K,
    base: O[K],
) => void;

type AnyAnim<O, N> = Anim<O, N, any>;

export class Animator<O, N> {
    #base = new Map<keyof O, O[keyof O]>();
    #lastWritten = new Map<keyof O, O[keyof O]>();
    #drivenLastUpdate = new Set<keyof O>();
    constructor(
        public animations: AnyAnim<O, N>[],
        public setters: Partial<{ [K in keyof O]: SetterMixer<O, K> }> = {},
        public defaultSetter: SetterMixer<
            O,
            keyof O
        > = defaultMixer as SetterMixer<O, keyof O>,
    ) {}
    /** Every key any animation could drive, stopped or not. */
    getKeys(): (keyof O)[] {
        const seen = new Set<keyof O>();
        for (const anim of this.animations)
            for (const key of anim.keys) seen.add(key);
        return [...seen];
    }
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
    /** Stop everything; next update() restores every key to its base. */
    stopAll() {
        for (let anim of this.animations) {
            anim.stop();
        }
    }
    /** The base value for a key, captured from object if not yet known. */
    getBase<K extends keyof O>(object: O, key: K): O[K] {
        if (!this.#base.has(key)) this.#captureBase(object, key);
        return this.#base.get(key) as O[K];
    }
    /** Move the base value; relative channels and stop-restore follow it. */
    setBase<K extends keyof O>(key: K, value: O[K]) {
        this.#base.set(key, cloneValue(value));
    }
    /**
     * Proxy for script code: base.x reads/writes the base value of x, the
     * "realX" that driven obj.x is computed from.
     */
    base(object: O): O {
        return new Proxy(object as object, {
            get: (_t, key) => this.getBase(object, key as keyof O),
            set: (_t, key, value) => {
                this.setBase(key as keyof O, value);
                return true;
            },
        }) as O;
    }
    #captureBase(object: O, key: keyof O) {
        this.#base.set(key, cloneValue(object[key]));
    }
    update(object: O, dt: number) {
        const keys = this.getKeys();
        // Capture/adopt base values before anything writes.
        for (const key of keys) {
            if (!this.#base.has(key)) {
                this.#captureBase(object, key);
            } else if (
                !this.#drivenLastUpdate.has(key) &&
                this.#lastWritten.has(key) &&
                !deepEqual(object[key], this.#lastWritten.get(key))
            ) {
                // Script wrote obj[key] directly while it was idle: adopt.
                this.#captureBase(object, key);
            }
        }
        const animations = this.animations;
        const shadowed = new Set(
            animations.flatMap((a) =>
                a.state !== AnimState.STOPPED ? a.shadows : [],
            ),
        );
        // Pose every non-shadowed animation; results are parallel to keys.
        const posed = new Map<
            AnyAnim<O, N>,
            ([value: O[keyof O], weight: number] | undefined)[]
        >();
        for (const animation of animations) {
            if (shadowed.has(animation.name)) continue;
            if (animation.state === AnimState.STOPPED) continue;
            posed.set(
                animation,
                animation.update(dt, (key) => this.#base.get(key)),
            );
        }
        // A finished sticky animation yields to any live driver of its keys.
        for (const animation of animations) {
            if (animation.state !== AnimState.FINISHED_STICKY) continue;
            const mine = posed.get(animation);
            if (!mine) continue;
            let yields = false;
            outer: for (const { 0: other, 1: results } of posed) {
                if (other === animation) continue;
                if (other.state === AnimState.FINISHED_STICKY) continue;
                for (let j = 0; j < other.keys.length && !yields; j++) {
                    const r = results[j];
                    if (
                        r &&
                        r[1] > 0 &&
                        animation.keys.includes(other.keys[j]!)
                    )
                        yields = true;
                    break outer;
                }
            }
            if (yields) {
                animation.stop();
                posed.delete(animation);
            }
        }
        const byKey = new Map<keyof O, [value: O[keyof O], weight: number][]>();
        for (const key of keys) byKey.set(key, []);
        for (const { 0: animation, 1: results } of posed) {
            for (let j = 0; j < results.length; j++) {
                const r = results[j];
                if (r) byKey.get(animation.keys[j]!)!.push(r);
            }
        }
        this.#drivenLastUpdate.clear();
        for (const key of keys) {
            const values = byKey.get(key)!;
            if (values.some((v) => v[1] > 0)) this.#drivenLastUpdate.add(key);
            (this.setters[key] ?? this.defaultSetter)(
                object,
                values as [value: O[typeof key], weight: number][],
                key,
                this.#base.get(key) as O[typeof key],
            );
            this.#lastWritten.set(key, cloneValue(object[key]));
        }
    }
}

const cloneValue = <T>(value: T): T => {
    if (value instanceof Vec2) return Vec2_clone(value) as T;
    if (isArray(value)) return value.map(cloneValue) as T;
    return value;
};

export interface AnimOpt<N> {
    sticky?: boolean;
    shadows?: N[];
    stops?: N[];
}

export enum AnimState {
    STOPPED,
    RUNNING,
    PAUSED,
    FINISHED_STICKY,
}

export class Anim<
    O,
    N,
    Ks extends readonly (keyof O)[] = readonly (keyof O)[],
> {
    time = 0;
    state = AnimState.STOPPED;
    sticky: boolean;
    shadows: N[];
    stops: N[];
    /** Keys this animation could drive; parallel to channels and results. */
    readonly keys: Ks;
    constructor(
        public name: N,
        public channels: {
            [I in keyof Ks]: AnimChannel<O, Ks[I]>;
        } = [] as never,
        public opt: AnimOpt<N> = {},
    ) {
        this.sticky = opt.sticky ?? false;
        this.shadows = opt.shadows ?? [];
        this.stops = opt.stops ?? [];
        this.keys = channels.map((c) => c.target) as unknown as Ks;
    }
    play() {
        this.state = AnimState.RUNNING;
        this.time = 0;
        for (const channel of this.channels as AnimChannel<O, keyof O>[])
            channel.reset();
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
    /**
     * Advance (if running) and pose. Returns a parallel array: result i is
     * [value, weight] for keys[i], or undefined if that channel is done and not
     * sticky. A stopped animation returns all-undefined.
     */
    update(
        dt: number,
        baseOf: (key: keyof O) => O[keyof O] | undefined = () => undefined,
    ): ([value: O[keyof O], weight: number] | undefined)[] {
        const channels = this.channels as AnimChannel<O, keyof O>[];
        if (this.state === AnimState.STOPPED)
            return channels.map(() => undefined);
        if (this.state === AnimState.RUNNING) this.time += dt;
        const t = this.time;
        const out: ([value: O[keyof O], weight: number] | undefined)[] = [];
        let done = channels.length > 0;
        for (let i = 0; i < channels.length; i++) {
            const channel = channels[i]!;
            const { 0: channelDone, 1: value } = channel.calc(
                t,
                baseOf(channel.target),
            );
            done &&= channelDone;
            out.push([value, channel.weight]);
        }
        if (done) {
            if (!this.sticky) {
                this.stop();
                return channels.map(() => undefined);
            }
            // Sticky: hold the end pose at full weight until stopped,
            // shadowed, or another live animation drives the same key
            // (Animator stops it then).
            this.state = AnimState.FINISHED_STICKY;
        }
        return out;
    }
}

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
    /** Duration of the segment starting at this keyframe, in seconds */
    duration: number;
    /**
     * If a function, it gets called to re-roll the value every time the
     * animation loops
     */
    value: T | (() => T);
    /**
     * The current keyframe value on this loop. Re-rolled from {@link value} on
     * play and at every loop boundary; do not set by hand.
     */
    x?: T;
    easing?: EaseFunc;
}

export class AnimChannel<O, N extends keyof O> {
    loops: number;
    direction: TimeDirection;
    interpolator: Interpolator<O[N]>;
    /** TOTAL duration, computed from keyframes. */
    duration!: number;
    weight: number;
    #rolledLoop = -1;
    constructor(
        public target: N,
        public keyframes: Keyframe<O[N]>[],
        opt: AnimChannelOpt<O[N]>,
        /**
         * Should add or multiply in the origin (base) value if in relative
         * mode. Receives the Animator's current base for the target key, so
         * script moving the base mid-animation is followed.
         */
        public applyOrigin: (relative: O[N], base: O[N]) => O[N] = id,
    ) {
        this.direction = opt.direction ?? "forward";
        this.loops = opt.loops ?? Infinity;
        this.interpolator = opt.interpolator;
        this.weight = opt.weight ?? 1;
        this.calcTables();
        this.reset();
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
    /** Re-roll function-valued keyframes; called on play and loop wrap. */
    reset() {
        // Rolled lazily by the next calc(), so play()+update(0) rolls once.
        this.#rolledLoop = -1;
    }
    #roll() {
        for (const k of this.keyframes)
            k.x =
                typeof k.value === "function"
                    ? (k.value as () => O[N])()
                    : (k.value as O[N]);
    }

    calc(t: number, base?: O[N]): [done: boolean, value: O[N]] {
        const { 0: k1, 1: k2, 2: rt, 3: done } = this.getKeyframe(t);
        const e = k1.easing ?? id;
        const raw = rt === 0 ? k1.x! : this.interpolator(k1.x!, k2.x!, e(rt));
        return [done, this.applyOrigin(raw, base as O[N])];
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
        const lastKeyframe = last(keyframes);
        if (count === 0 || duration <= 0 || loops <= 0) {
            return [lastKeyframe, lastKeyframe, 0, true];
        }
        // Check how many loops we've made
        const loopCount = max(0, t) / duration;
        const loopIndex = Math.trunc(loopCount);
        if (loopIndex !== this.#rolledLoop) {
            this.#rolledLoop = loopIndex;
            this.#roll();
        }
        if (loopCount < loops) {
            // Split looped and actual time
            let p = max(0, t) - loopIndex * duration;
            // Reverse if needed
            if (
                direction == "reverse" ||
                (direction == "pingpong" && loopIndex % 2 === 1)
            )
                p = duration - p;
            // p == duration only at the reverse/pingpong start instant:
            // that is the last keyframe, held.
            if (p >= duration) {
                return [lastKeyframe, lastKeyframe, 0, false];
            }
            for (let i = 0, j = 1; i < count; i++, j++) {
                const k = keyframes[i]!;
                const d = k.duration;
                if (p < d) {
                    return [
                        k,
                        keyframes[
                            j === count ? (loopIndex + 1 >= loops ? i : 0) : j
                        ]!,
                        d === 0 ? 0 : p / d,
                        false,
                    ];
                }
                p -= d;
            }
            return [lastKeyframe, lastKeyframe, 0, false];
        }
        return [lastKeyframe, lastKeyframe, 0, true];
    }
}

// --- SetterMixer helpers -------------------------------------------------
// All bundled mixers write `base` when values is empty; and mix the values together
// by weight (giving equal weight if the weights are all zero).

export const scalarMixer: SetterMixer<Record<string, number>, string> = (
    obj,
    values,
    key,
    base,
) => {
    // let total = 0;
    // let sum = 0;
    // for (const [value, weight] of values) {
    //     if (weight <= 0) continue;
    //     total += weight;
    //     sum += value * weight;
    // }
    // obj[key] =
    //     total === 0
    //         ? base
    //         : total >= 1
    //           ? sum / total
    //           : base * (1 - total) + sum;
};

export const vec2Mixer: SetterMixer<Record<string, Vec2>, string> = (
    obj,
    values,
    key,
    base,
) => {
    // let total = 0;
    // let x = 0;
    // let y = 0;
    // for (const [value, weight] of values) {
    //     if (weight <= 0) continue;
    //     total += weight;
    //     x += value.x * weight;
    //     y += value.y * weight;
    // }
    // const out = obj[key]!;
    // if (total === 0) {
    //     out.x = base.x;
    //     out.y = base.y;
    // } else if (total >= 1) {
    //     out.x = x / total;
    //     out.y = y / total;
    // } else {
    //     out.x = base.x * (1 - total) + x;
    //     out.y = base.y * (1 - total) + y;
    // }
};

export const lastWinsMixer: SetterMixer<Record<string, unknown>, string> = (
    obj,
    values,
    key,
    base,
) => {
    // let result = base;
    // for (const [value, weight] of values) if (weight > 0) result = value;
    // obj[key] = result;
};

export const defaultMixer: SetterMixer<Record<string, unknown>, string> = (
    obj,
    values,
    key,
    base,
) => {
    // if (typeof base === "number")
    //     return scalarMixer(
    //         obj as Record<string, number>,
    //         values as [number, number][],
    //         key,
    //         base,
    //     );
    // if (base instanceof Vec2)
    //     return vec2Mixer(
    //         obj as Record<string, Vec2>,
    //         values as [Vec2, number][],
    //         key,
    //         base,
    //     );
    // return lastWinsMixer(obj, values, key, base);
};

// --- applyOrigin helpers -------------------------------------------------

/** Relative scalar: base + offset. */
export const relativeAdd = (offset: number, base: number) => base + offset;
/** Relative scalar: base * factor. */
export const relativeMul = (factor: number, base: number) => base * factor;
/** Relative Vec2: base + offset (new Vec2; mixer writes it in place). */
export const relativeVec2Add = Vec2_add;

// --- Channel shorthand ---------------------------------------------------

type KeyframeInput<T> = [duration: number, value: T | (() => T)][];

export const equalDurationKeyframes = <T>(values: T[], dt: number): KeyframeInput<T> =>
    values.map(v => [dt, v]);

/** Scalar channel with linear interpolation. */
export const scalarChannel = <O, N extends keyof O>(
    target: N & (O[N] extends number ? N : never),
    keyframes: KeyframeInput<number>,
    opt: Omit<AnimChannelOpt<number>, "interpolator"> &
        Partial<Pick<AnimChannelOpt<number>, "interpolator">> = {},
    applyOrigin?: (relative: number, base: number) => number,
) =>
    new AnimChannel<O, N>(
        target,
        keyframes.map(
            ([duration, value]) => ({ duration, value }) as Keyframe<O[N]>,
        ),
        {
            interpolator: lerpNumber,
            ...opt,
        },
        applyOrigin as never,
    );

// TODO: angle channel.

/** Discrete/index channel: holds each keyframe, no interpolation. */
export const indexChannel = <O, N extends keyof O>(
    target: N,
    keyframes: KeyframeInput<O[N]>,
    opt: Omit<AnimChannelOpt<O[N]>, "interpolator"> = {},
) =>
    new AnimChannel<O, N>(
        target,
        keyframes.map(([duration, value]) => ({ duration, value, easing: easings.none })),
        { interpolator: id, ...opt },
    );

/** Vec2 channel with componentwise linear interpolation. */
export const vec2Channel = <O, N extends keyof O>(
    target: N & (O[N] extends Vec2 ? N : never),
    keyframes: KeyframeInput<Vec2>,
    opt: Omit<AnimChannelOpt<Vec2>, "interpolator"> &
        Partial<Pick<AnimChannelOpt<Vec2>, "interpolator">> = {},
    applyOrigin?: (relative: Vec2, base: Vec2) => Vec2,
) =>
    new AnimChannel<O, N>(
        target,
        keyframes.map(
            ([duration, value]) => ({ duration, value }) as Keyframe<O[N]>,
        ),
        {
            interpolator: Vec2_lerp,
            ...opt,
        } as unknown as AnimChannelOpt<O[N]>,
        applyOrigin as never,
    );

// TODO: spherical interpolation.

// TODO: followMotion spline evaluation from KAPLAY (needs spline curve
// evaluation in game-math first).
