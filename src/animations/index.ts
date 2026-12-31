import {
    PartialBy,
    Vec2,
    Vec2_add,
    Vec2_clone,
    Vec2_copy,
    Vec2_lerp,
    deepEqual,
    lerpNumber,
} from "@r47onfire/game-math";
import { isArray, last } from "lib0/array";
import { id } from "lib0/function";
import { abs, floor, max } from "lib0/math";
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
    dt: number,
) => void;

/** Mixes weighted values into one value to set. Empty values -> base. */
export type Mixer<T> = (values: [value: T, weight: number][], base: T) => T;
/** Stores one value on obj[key], efficiently (Vec2 in place). */
export type Setter<O, K extends keyof O> = (
    obj: O,
    value: O[K],
    key: K,
) => void;

/** Compose a Mixer and a Setter into a SetterMixer. */
export const makeSetterMixer =
    <O, K extends keyof O>(
        mixer: Mixer<O[K]>,
        setter: Setter<O, K>,
    ): SetterMixer<O, K> =>
    (obj, values, key, base) =>
        setter(obj, mixer(values, base), key);

/**
 * Higher-order SetterMixer: exponential smoothing toward the mixed target.
 * alpha = 1 - exp(-rate * dt), so convergence is frame-rate independent; the
 * mixer is used a second time with weights (1-alpha, alpha) for (current,
 * target). dt <= 0 holds still; first call snaps if current is undefined.
 * Useful for camera follow, UI, procedural offsets -- anywhere the driven value
 * should chase rather than jump.
 */
export const smoothingSetterMixer =
    <O, K extends keyof O>(
        mixer: Mixer<O[K]>,
        setter: Setter<O, K>,
        rate: number,
    ): SetterMixer<O, K> =>
    (obj, values, key, base, dt) => {
        const target = mixer(values, base);
        const current = obj[key];
        if (current === undefined || dt === undefined)
            return setter(obj, target, key);
        const alpha = 1 - Math.exp(-rate * max(0, dt));
        setter(
            obj,
            mixer(
                [
                    [current, 1 - alpha],
                    [target, alpha],
                ],
                base,
            ),
            key,
        );
    };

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
            if (
                animation.state === AnimState.STOPPED &&
                !(animation.finished && animation.speed < 0)
            )
                continue;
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
                        r[1] !== 0 &&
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
            if (values.some((v) => v[1] !== 0)) this.#drivenLastUpdate.add(key);
            (this.setters[key] ?? this.defaultSetter)(
                object,
                values as [value: O[typeof key], weight: number][],
                key,
                this.#base.get(key) as O[typeof key],
                dt,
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
    /**
     * Playback speed multiplier. Composes with each channel's speed. 0 freezes
     * in place while still RUNNING (distinct from PAUSED). Negative plays in
     * reverse: time runs backwards through the poses; infinite loops wrap,
     * finite loops finish at the start.
     *
     * @default 1
     */
    speed?: number;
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
    /**
     * See {@link AnimOpt.speed}. Mutable mid-flight without a pose jump (time
     * accumulates dt * speed).
     */
    speed: number;
    sticky: boolean;
    #finished = false;
    /** Finished a finite run; negative speed rewinds it. */
    get finished() {
        return this.#finished;
    }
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
        this.speed = opt.speed ?? 1;
        this.sticky = opt.sticky ?? false;
        this.shadows = opt.shadows ?? [];
        this.stops = opt.stops ?? [];
        this.keys = channels.map((c) => c.target) as unknown as Ks;
    }
    play() {
        this.state = AnimState.RUNNING;
        this.#finished = false;
        this.time = 0;
        for (const channel of this.channels as AnimChannel<O, keyof O>[])
            channel.reset();
    }
    stop() {
        this.state = AnimState.STOPPED;
        this.#finished = false;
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
        // A finished finite animation rewound by negative speed resumes.
        if (this.#finished && this.speed < 0 && dt > 0)
            this.state = AnimState.RUNNING;
        if (this.state === AnimState.STOPPED)
            return channels.map(() => undefined);
        // NaN dt/speed must not poison the single clock permanently.
        if (
            this.state === AnimState.RUNNING &&
            Number.isFinite(dt) &&
            Number.isFinite(this.speed)
        )
            this.time += dt * this.speed;
        const out: ([value: O[keyof O], weight: number] | undefined)[] = [];
        let done = channels.length > 0;
        for (let i = 0; i < channels.length; i++) {
            const channel = channels[i]!;
            // Single Anim clock; channel evaluates at
            // timeOrigin + time * channel.speed (see AnimChannelOpt.speed).
            channel.time = this.time;
            const { 0: channelDone, 1: value } = channel.calc(
                baseOf(channel.target),
            );
            done &&= channelDone;
            out.push([value, channel.weight]);
        }
        if (done) {
            if (!this.sticky) {
                this.stop();
                this.#finished = true;
                return channels.map(() => undefined);
            }
            this.#finished = true;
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
    /**
     * Per-channel speed multiplier, composing with the {@link Anim}'s speed.
     * Negative reverses this channel only. There is one Anim clock; the channel
     * is evaluated at timeOrigin + animTime * speed. Changing speed mid-flight
     * recalculates {@link timeOrigin} from the last seen anim time so the pose
     * does not jump.
     *
     * @default 1
     */
    speed?: number;
    /** Initial evaluation-time offset; see {@link speed}. Default 0. */
    timeOrigin?: number;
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
    #speed: number;
    /**
     * Evaluation-time offset: evalTime = timeOrigin + animTime * speed.
     * Adjusted by the speed setter to keep evalTime continuous.
     */
    timeOrigin: number;
    /**
     * Time used in {@link calc()}. {@link Anim} changes this to advance the
     * animation. (Changing it manually has no effect if this channel is added
     * to an Anim, since Anim will just overwrite it.)
     */
    time = 0;
    /** Speed multiplier; see {@link AnimChannelOpt.speed}. */
    get speed() {
        return this.#speed;
    }
    set speed(newSpeed: number) {
        const old = Number.isFinite(this.#speed) ? this.#speed : 0;
        const next = Number.isFinite(newSpeed) ? newSpeed : 0;
        // Keep evalTime continuous at the last seen anim time.
        this.timeOrigin -= this.time * (next - old);
        this.#speed = newSpeed;
    }
    #rolledLoop = NaN; // NaN: no loop rolled yet (loop -1 is real, reverse)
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
        this.#speed = opt.speed ?? 1;
        this.timeOrigin = opt.timeOrigin ?? 0;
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
        this.#rolledLoop = NaN;
        this.time = 0;
        // Note: timeOrigin is not reset here; play() seeks anim time to 0,
        // and a nonzero origin is an intentional phase offset.
    }
    #roll() {
        for (const k of this.keyframes)
            k.x =
                typeof k.value === "function"
                    ? (k.value as () => O[N])()
                    : (k.value as O[N]);
    }

    calc(base?: O[N]): [done: boolean, value: O[N]] {
        const {
            0: k1,
            1: k2,
            2: rt,
            3: done,
        } = this.getKeyframe(this.timeOrigin + this.time * this.#speed);
        const e = k1.easing ?? id;
        const raw = rt === 0 ? k1.x! : this.interpolator(k1.x!, k2.x!, e(rt));
        return [done, this.applyOrigin(raw, base as O[N])];
    }

    /** Re-roll function keyframes when the loop index changes. */
    #rollFor(loopIndex: number) {
        if (loopIndex !== this.#rolledLoop) {
            this.#rolledLoop = loopIndex;
            this.#roll();
        }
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
        // One scan for all directions: dirMul folds direction into the
        // evaluation time (pingpong flips it on odd loops), so phase is
        // always dirMul * t modulo duration. Reverse negative time
        // (negative speed) double-reverses into forward progression.
        const loopIndex = floor(t / duration);
        const doubleReversed = direction === "reverse" && t < 0;
        const dirMul: 1 | -1 =
            direction === "reverse" ||
            (direction === "pingpong" && ((loopIndex % 2) + 2) % 2 === 1)
                ? -1
                : 1;
        // Finite bounds: before the start finishes at the first keyframe
        // (forward/pingpong), past loops * duration at the last -- in
        // either time direction for reverse.
        if (loops !== Infinity) {
            if (t < 0 && direction !== "reverse") {
                this.#rollFor(0);
                return [keyframes[0]!, keyframes[0]!, 0, true];
            }
            if (t >= loops * duration) {
                this.#rollFor(loopIndex);
                return [lastKeyframe, lastKeyframe, 0, true];
            }
            if (direction === "reverse" && -t >= loops * duration) {
                return [lastKeyframe, lastKeyframe, 0, true];
            }
        }
        // Re-roll per loop; double-reversed time counts loops in its
        // forward progression, so crossing t=0 does not re-roll.
        this.#rollFor(floor((doubleReversed ? -t : t) / duration));
        const s = dirMul * t;
        let p = s - floor(s / duration) * duration;
        // p == 0 at a mirrored boundary is the last keyframe, held
        // (reverse start, pingpong turn-around), except double-reversed
        // progression, which starts at the first keyframe.
        if (p === 0 && dirMul < 0 && !doubleReversed) {
            return [lastKeyframe, lastKeyframe, 0, false];
        }
        // Finite last loop: last segment holds the last keyframe instead
        // of wrapping to the first (double-reversed always wraps).
        const holdLast =
            loops !== Infinity && loopIndex + 1 >= loops && !doubleReversed;
        for (let i = 0, j = 1; i < count; i++, j++) {
            const k = keyframes[i]!;
            const d = k.duration;
            if (p < d) {
                return [
                    k,
                    keyframes[j === count ? (holdLast ? i : 0) : j]!,
                    d === 0 ? 0 : p / d,
                    false,
                ];
            }
            p -= d;
        }
        return [lastKeyframe, lastKeyframe, 0, false];
    }
}

// --- Mixer / Setter helpers ----------------------------------------------
// Bundled mixers write `base` when values is empty, and mix by weight
// normalized (weights are relative influence); all-zero weights (finished
// sticky only) get equal weight. The *Remainder variants instead treat
// weight as absolute influence against the base: total weight < 1 blends
// the remainder from base -- useful for fade-in/out and partial procedural
// influence, where normalized mixing would jump to full pose at any weight.

const weightsOf = <T>(values: [T, number][]) => {
    let total = 0;
    for (const [, w] of values) total += abs(w);
    return total;
};

export const mixScalar: Mixer<number> = (values, base) => {
    if (!values.length) return base;
    const total = weightsOf(values);
    let sum = 0;
    if (total === 0) {
        for (const { 0: v } of values) sum += v;
        return sum / values.length;
    }
    for (const { 0: v, 1: w } of values) sum += v * w;
    return sum / total;
};
export const mixScalarRemainder: Mixer<number> = (values, base) => {
    if (!values.length) return base;
    const total = weightsOf(values);
    if (total === 0) return mixScalar(values, base);
    let sum = 0;
    for (const { 0: v, 1: w } of values) sum += v * w;
    return total >= 1 ? sum / total : base * (1 - total) + sum;
};

export const mixVec2: Mixer<Vec2> = (values, base) => {
    if (!values.length) return base;
    const total = weightsOf(values);
    let x = 0,
        y = 0;
    if (total === 0) {
        for (const { 0: v } of values) {
            x += v.x;
            y += v.y;
        }
        return new Vec2(x / values.length, y / values.length);
    }
    for (const { 0: v, 1: w } of values) {
        x += v.x * w;
        y += v.y * w;
    }
    return new Vec2(x / total, y / total);
};
export const mixVec2Remainder: Mixer<Vec2> = (values, base) => {
    if (!values.length) return base;
    const total = weightsOf(values);
    if (total === 0 || total >= 1) return mixVec2(values, base);
    let x = base.x * (1 - total),
        y = base.y * (1 - total);
    for (const { 0: v, 1: w } of values) {
        x += v.x * w;
        y += v.y * w;
    }
    return new Vec2(x, y);
};

/** Discrete values: last nonzero-weight wins; all-zero -> last (equal). */
export const mixLastWins: Mixer<unknown> = (values, base) => {
    let result = base;
    for (const { 0: v, 1: w } of values) if (w !== 0) result = v;
    if (result === base && values.length && weightsOf(values) === 0)
        result = last(values)![0];
    return result;
};

export const mixDefault: Mixer<unknown> = (values, base) =>
    typeof base === "number"
        ? mixScalar(values as [number, number][], base)
        : base instanceof Vec2
          ? mixVec2(values as [Vec2, number][], base)
          : mixLastWins(values, base);
export const mixDefaultRemainder: Mixer<unknown> = (values, base) =>
    typeof base === "number"
        ? mixScalarRemainder(values as [number, number][], base)
        : base instanceof Vec2
          ? mixVec2Remainder(values as [Vec2, number][], base)
          : mixLastWins(values, base);

export const scalarSetter: Setter<Record<string, number>, string> = (
    obj,
    v,
    key,
) => {
    obj[key] = v;
};
/** Writes components in place, preserving Vec2 identity (body sync). */
export const vec2Setter: Setter<Record<string, Vec2>, string> = (
    obj,
    v,
    key,
) => {
    const out = obj[key]!;
    if (out) Vec2_copy(v, out);
    else obj[key] = v;
};
export const defaultSetter: Setter<Record<string, unknown>, string> = (
    obj,
    v,
    key,
) => {
    if (v instanceof Vec2 && obj[key] instanceof Vec2)
        vec2Setter(obj as Record<string, Vec2>, v, key);
    else obj[key] = v;
};

export const scalarMixer = /* @__PURE__ */ makeSetterMixer(
    mixScalar,
    scalarSetter,
);
export const scalarRemainderMixer = /* @__PURE__ */ makeSetterMixer(
    mixScalarRemainder,
    scalarSetter,
);
export const vec2Mixer = /* @__PURE__ */ makeSetterMixer(mixVec2, vec2Setter);
export const vec2RemainderMixer = /* @__PURE__ */ makeSetterMixer(
    mixVec2Remainder,
    vec2Setter,
);
export const lastWinsMixer = /* @__PURE__ */ makeSetterMixer(
    mixLastWins,
    defaultSetter,
);
export const defaultMixer = /* @__PURE__ */ makeSetterMixer(
    mixDefault,
    defaultSetter,
);
export const defaultRemainderMixer = /* @__PURE__ */ makeSetterMixer(
    mixDefaultRemainder,
    defaultSetter,
);

// --- applyOrigin helpers -------------------------------------------------

/** Relative scalar: base + offset. */
export const relativeAdd = (offset: number, base: number) => base + offset;
/** Relative scalar: base * factor. */
export const relativeMul = (factor: number, base: number) => base * factor;
/** Relative Vec2: base + offset (new Vec2; mixer writes it in place). */
export const relativeVec2Add = Vec2_add;

// --- Channel shorthand ---------------------------------------------------

type KeyframeInput<T> = [duration: number, value: T | (() => T)][];

export const equalDurationKeyframes = <T>(
    values: T[],
    dt: number,
): KeyframeInput<T> => values.map((v) => [dt, v]);

/**
 * Channel with a caller-supplied interpolation function: pass lerpNumbers,
 * lerpAngles (shortest arc, degrees), Vec2_lerp, Vec2_spherical_lerp, or any
 * (a, b, t) => value.
 */
export const createChannel = <O, N extends keyof O>(
    target: N,
    keyframes: KeyframeInput<O[N]>,
    opt: AnimChannelOpt<O[N]>,
    applyOrigin?: (relative: O[N], base: O[N]) => O[N],
) =>
    new AnimChannel<O, N>(
        target,
        keyframes.map(([duration, value]) => ({ duration, value })),
        opt,
        applyOrigin,
    );

/**
 * {@link customLerpChannel} but defaults to {@link lerpNumber} for linear
 * interpolation of numbers.
 */
export const scalarChannel = <O, N extends keyof O>(
    target: N & (O[N] extends number ? N : never),
    keyframes: KeyframeInput<number>,
    opt: PartialBy<AnimChannelOpt<number>, "interpolator"> = {},
    applyOrigin?: (relative: number, base: number) => number,
) =>
    createChannel<O, N>(
        target,
        keyframes as KeyframeInput<O[N]>,
        // Typescript is too stupid to see that O[N] is number via the target constraint.
        {
            interpolator: opt.interpolator ?? lerpNumber,
            ...opt,
        } as unknown as AnimChannelOpt<O[N]>,
        applyOrigin as never,
    );
/**
 * Vec2 channel, componentwise lerp by default (pass Vec2_spherical_lerp to
 * turn).
 */
export const vec2Channel = <O, N extends keyof O>(
    target: N & (O[N] extends Vec2 ? N : never),
    keyframes: KeyframeInput<Vec2>,
    opt: PartialBy<AnimChannelOpt<Vec2>, "interpolator"> = {},
    applyOrigin?: (relative: Vec2, base: Vec2) => Vec2,
) =>
    createChannel<O, N>(
        target,
        keyframes as KeyframeInput<O[N]>,
        // Typescript is too stupid to see that O[N] is Vec2 via the target constraint.
        {
            interpolator: opt.interpolator ?? Vec2_lerp,
            ...opt,
        } as unknown as AnimChannelOpt<O[N]>,
        applyOrigin as never,
    );

/** Discrete/index channel: holds each keyframe, no interpolation. */
export const indexChannel = <O, N extends keyof O>(
    target: N,
    keyframes: KeyframeInput<O[N]>,
    opt: Omit<AnimChannelOpt<O[N]>, "interpolator"> = {},
) =>
    new AnimChannel<O, N>(
        target,
        keyframes.map(([duration, value]) => ({
            duration,
            value,
            easing: easings.none,
        })),
        { ...opt, interpolator: id },
    );

// TODO: followMotion spline evaluation from KAPLAY (needs spline curve evaluation in game-math first).
