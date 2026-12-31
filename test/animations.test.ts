import {
    Degrees,
    lerpAngle,
    lerpNumber,
    Vec2,
    Vec2_lerp,
    Vec2_spherical_lerp,
} from "@r47onfire/game-math";
import { describe, expect, test } from "bun:test";
import {
    Anim,
    Animator,
    AnimState,
    createChannel,
    indexChannel,
    mixScalar,
    mixScalarRemainder,
    relativeAdd,
    relativeVec2Add,
    scalarChannel,
    scalarRemainderMixer,
    scalarSetter,
    smoothingSetterMixer,
    vec2Channel,
} from "../src/animations/index";

type Obj = { x: number; angle: Degrees; frame: number; pos: Vec2 };
const makeObj = (): Obj => ({
    x: 10,
    angle: 10 as Degrees,
    frame: 0,
    pos: new Vec2(100, 50),
});

describe("animations", () => {
    test("parallel array: keys known while stopped, results align", () => {
        const anim = new Anim<Obj, string, readonly ["x", "frame"]>("a", [
            scalarChannel(
                "x",
                [
                    [1, 0],
                    [1, 100],
                ],
                { loops: 1 },
            ),
            indexChannel(
                "frame",
                [
                    [1, 3],
                    [1, 4],
                ],
                { loops: 1 },
            ),
        ]);
        expect(anim.keys).toEqual(["x", "frame"]);
        expect(anim.update(0)).toEqual([undefined, undefined]);
        anim.play();
        const r = anim.update(0.5);
        expect(r[0]).toEqual([50, 1]);
        expect(r[1]).toEqual([3, 1]);
    });

    test("blending weights normalized (relative influence)", () => {
        const obj = makeObj();
        const a = new Anim<Obj, string, readonly ["x"]>("a", [
            scalarChannel("x", [[10, 110]], { weight: 0.5 }),
        ]);
        const b = new Anim<Obj, string, readonly ["x"]>("b", [
            scalarChannel("x", [[10, 210]], { weight: 0.5 }),
        ]);
        const animator = new Animator<Obj, string>([a, b]);
        animator.play("a");
        animator.update(obj, 0);
        // normalized: single driver at any weight is full pose
        expect(obj.x).toBe(110);
        animator.play("b");
        animator.update(obj, 0);
        // equal weights normalize: (110+210)/2
        expect(obj.x).toBe(160);
    });

    test("stopAll restores base via empty mixer call", () => {
        const obj = makeObj();
        const seen: number[] = [];
        const a = new Anim<Obj, string, readonly ["x"]>("a", [
            scalarChannel(
                "x",
                [
                    [1, 0],
                    [1, 100],
                ],
                { loops: 1 },
            ),
        ]);
        const animator = new Animator<Obj, string>([a], {
            x: (o, values, key, base) => {
                seen.push(values.length);
                o[key] = values.length ? values[0]![0] : base;
            },
        });
        animator.play("a");
        animator.update(obj, 0.5);
        expect(obj.x).toBe(50);
        animator.stopAll();
        animator.update(obj, 0);
        expect(obj.x).toBe(10);
        expect(seen).toEqual([1, 0]);
    });

    test("script updates base mid-animation; relative channel follows", () => {
        const obj = makeObj();
        const a = new Anim<Obj, string, readonly ["x"]>("a", [
            scalarChannel("x", [[10, 5]], {}, relativeAdd),
        ]);
        const animator = new Animator<Obj, string>([a]);
        animator.play("a");
        animator.update(obj, 0);
        expect(obj.x).toBe(15);
        animator.base(obj).x = 100;
        animator.update(obj, 0);
        expect(obj.x).toBe(105);
        animator.stopAll();
        animator.update(obj, 0);
        expect(obj.x).toBe(100);
    });

    test("direct write while idle is adopted as base", () => {
        const obj = makeObj();
        const a = new Anim<Obj, string, readonly ["x"]>("a", [
            scalarChannel("x", [[10, 5]], {}, relativeAdd),
        ]);
        const animator = new Animator<Obj, string>([a]);
        animator.update(obj, 0);
        obj.x = 40;
        animator.play("a");
        animator.update(obj, 0);
        expect(obj.x).toBe(45);
    });

    test("shadowing and stops", () => {
        const obj = makeObj();
        const low = new Anim<Obj, string, readonly ["x"]>("low", [
            scalarChannel("x", [[10, 0]]),
        ]);
        const high = new Anim<Obj, string, readonly ["x"]>(
            "high",
            [scalarChannel("x", [[10, 100]])],
            { shadows: ["low"], stops: ["low"] },
        );
        const animator = new Animator<Obj, string>([low, high]);
        animator.play("low");
        animator.update(obj, 0);
        expect(obj.x).toBe(0);
        animator.play("high");
        animator.update(obj, 0);
        expect(obj.x).toBe(100);
        animator.stop("high");
        animator.update(obj, 0);
        // low was stopped by high's stops, so base returns
        expect(obj.x).toBe(10);
    });

    test("sticky holds end pose, yields to live driver", () => {
        const obj = makeObj();
        const sticky = new Anim<Obj, string, readonly ["x"]>(
            "sticky",
            [
                scalarChannel(
                    "x",
                    [
                        [1, 0],
                        [0.001, 100],
                    ],
                    { loops: 1 },
                ),
            ],
            { sticky: true },
        );
        const live = new Anim<Obj, string, readonly ["x"]>("live", [
            scalarChannel("x", [[10, 200]]),
        ]);
        const animator = new Animator<Obj, string>([sticky, live]);
        animator.play("sticky");
        animator.update(obj, 2);
        expect(obj.x).toBe(100);
        animator.update(obj, 1);
        expect(obj.x).toBe(100);
        animator.play("live");
        animator.update(obj, 0);
        expect(obj.x).toBe(200);
        animator.stop("live");
        animator.update(obj, 0);
        expect(obj.x).toBe(10);
    });

    test("loops, pingpong, reverse endpoints", () => {
        const obj = makeObj();
        const mk = (direction: "forward" | "reverse" | "pingpong") =>
            new Animator<Obj, string>([
                new Anim<Obj, string, readonly ["x"]>("a", [
                    scalarChannel(
                        "x",
                        [
                            [1, 0],
                            [1, 100],
                        ],
                        { direction },
                    ),
                ]),
            ]);
        const fwd = mk("forward");
        fwd.play("a");
        fwd.update(obj, 1.5);
        expect(obj.x).toBe(50);
        fwd.update(obj, 1); // t=2.5 wraps to 0.5
        expect(obj.x).toBe(50);

        const rev = mk("reverse");
        rev.play("a");
        rev.update(obj, 0);
        expect(obj.x).toBe(100);
        rev.update(obj, 0.5);
        expect(obj.x).toBe(50);

        const pp = mk("pingpong");
        pp.play("a");
        pp.update(obj, 2.5); // second loop reversed: p=1.5
        expect(obj.x).toBe(50);
        pp.update(obj, 1); // t=3.5 reversed p=0.5
        expect(obj.x).toBe(50);
        pp.update(obj, 1); // t=4.5 forward p=0.5
        expect(obj.x).toBe(50);
    });

    test("keyframe function re-rolls per loop", () => {
        const obj = makeObj();
        let rolls = 0;
        const a = new Anim<Obj, string, readonly ["x"]>("a", [
            scalarChannel("x", [
                [1, () => ++rolls * 100],
                [1, 0],
            ]),
        ]);
        const animator = new Animator<Obj, string>([a]);
        animator.play("a");
        animator.update(obj, 0);
        expect(obj.x).toBe(100);
        animator.update(obj, 2);
        expect(obj.x).toBe(200);
        expect(rolls).toBeGreaterThanOrEqual(2);
    });

    test("vec2 channel + relative, identity preserved, base not corrupted", () => {
        const obj = makeObj();
        const posRef = obj.pos;
        const a = new Anim<Obj, string, readonly ["pos"]>("a", [
            vec2Channel("pos", [[10, new Vec2(10, -10)]], {}, relativeVec2Add),
        ]);
        const animator = new Animator<Obj, string>([a]);
        animator.play("a");
        animator.update(obj, 0);
        expect(obj.pos).toBe(posRef);
        expect([obj.pos.x, obj.pos.y]).toEqual([110, 40]);
        animator.stopAll();
        animator.update(obj, 0);
        expect([obj.pos.x, obj.pos.y]).toEqual([100, 50]);
    });

    test("pause freezes pose", () => {
        const obj = makeObj();
        const a = new Anim<Obj, string, readonly ["x"]>("a", [
            scalarChannel("x", [
                [1, 0],
                [1, 100],
            ]),
        ]);
        const animator = new Animator<Obj, string>([a]);
        animator.play("a");
        animator.update(obj, 0.5);
        expect(obj.x).toBe(50);
        animator.pause("a");
        animator.update(obj, 10);
        expect(obj.x).toBe(50);
    });

    test("mixers: empty -> base, all-zero equal weight, remainder alternative", () => {
        expect(mixScalar([], 10)).toBe(10);
        expect(
            mixScalar(
                [
                    [100, 0],
                    [200, 0],
                ],
                10,
            ),
        ).toBe(150);
        expect(mixScalar([[110, 0.5]], 10)).toBe(110);
        // remainder: weight is absolute influence against base (fade-in)
        expect(mixScalarRemainder([[110, 0.5]], 10)).toBe(60);
        expect(mixScalarRemainder([], 10)).toBe(10);
        expect(
            mixScalarRemainder(
                [
                    [100, 0],
                    [200, 0],
                ],
                10,
            ),
        ).toBe(150);
        const obj = makeObj();
        const a = new Anim<Obj, string, readonly ["x"]>("a", [
            scalarChannel("x", [[10, 110]], { weight: 0.5 }),
        ]);
        const animator = new Animator<Obj, string>([a], {
            x: scalarRemainderMixer as never,
        });
        animator.play("a");
        animator.update(obj, 0);
        expect(obj.x).toBe(60);
    });

    test("smoothing setter: exponential, frame-rate independent", () => {
        const mk = () => {
            const obj = makeObj();
            const a = new Anim<Obj, string, readonly ["x"]>("a", [
                scalarChannel("x", [[10, 110]]),
            ]);
            const animator = new Animator<Obj, string>([a], {
                x: smoothingSetterMixer(mixScalar, scalarSetter, 2) as never,
            });
            animator.play("a");
            return { obj, animator };
        };
        const one = mk();
        one.animator.update(one.obj, 1);
        const many = mk();
        for (let i = 0; i < 10; i++) many.animator.update(many.obj, 0.1);
        // 10 + (110-10)*(1-exp(-2)) = 96.46..., same either way
        expect(one.obj.x).toBeCloseTo(10 + 100 * (1 - Math.exp(-2)), 6);
        expect(many.obj.x).toBeCloseTo(one.obj.x, 6);
        // dt=0 holds still
        const before = one.obj.x;
        one.animator.update(one.obj, 0);
        expect(one.obj.x).toBe(before);
    });

    test("speed multipliers: anim and channel compose, no jump on change", () => {
        const obj = makeObj();
        const a = new Anim<Obj, string, readonly ["x"]>(
            "a",
            [
                scalarChannel(
                    "x",
                    [
                        [1, 0],
                        [1, 100],
                    ],
                    { speed: 2 },
                ),
            ],
            { speed: 3 },
        );
        const animator = new Animator<Obj, string>([a]);
        animator.play("a");
        animator.update(obj, 0.25); // time = 0.25*3 = 0.75, channel evaluated at 0.75*2 = 1.5 -> halfway 0..100? segment2
        expect(obj.x).toBe(50);
        // Changing speed mid-flight does not jump the pose.
        a.speed = 1;
        animator.update(obj, 0);
        expect(obj.x).toBe(50);
        animator.update(obj, 0.25); // time = 1.0, channel evaluated at 2.0 -> wraps to 0
        expect(obj.x).toBe(0);
    });

    test("negative speed reverses; infinite wraps, finite finishes at start", () => {
        const obj = makeObj();
        const a = new Anim<Obj, string, readonly ["x"]>(
            "a",
            [
                scalarChannel("x", [
                    [1, 0],
                    [1, 100],
                ]),
            ],
            { speed: -1 },
        );
        const animator = new Animator<Obj, string>([a]);
        animator.play("a");
        animator.update(obj, 0.5); // t=-0.5 wraps to p=1.5
        expect(obj.x).toBe(50);
        animator.update(obj, 0.5); // t=-1 wraps to p=1
        expect(obj.x).toBe(100);

        const finite = new Anim<Obj, string, readonly ["x"]>(
            "f",
            [
                scalarChannel(
                    "x",
                    [
                        [1, 0],
                        [1, 100],
                    ],
                    { loops: 1 },
                ),
            ],
            { speed: -1 },
        );
        obj.x = 10;
        const animator2 = new Animator<Obj, string>([finite]);
        animator2.play("f");
        animator2.update(obj, 0.5); // reverse past start: done, base restored
        expect(finite.state).toBe(AnimState.STOPPED);
        expect(obj.x).toBe(10);
    });

    test("pause preserves speed (PAUSED is not speed 0)", () => {
        const obj = makeObj();
        const a = new Anim<Obj, string, readonly ["x"]>(
            "a",
            [
                scalarChannel("x", [
                    [1, 0],
                    [1, 100],
                ]),
            ],
            { speed: 2 },
        );
        const animator = new Animator<Obj, string>([a]);
        animator.play("a");
        animator.update(obj, 0.25); // t=0.5
        expect(obj.x).toBe(50);
        animator.pause("a");
        expect(a.state).toBe(AnimState.PAUSED);
        animator.update(obj, 10);
        expect(obj.x).toBe(50);
        expect(a.speed).toBe(2);
        animator.unpause("a");
        animator.update(obj, 0.25); // t=1.0 at speed 2, not speed 1
        expect(obj.x).toBe(100);
        // Speed 0 freezes but stays RUNNING, distinct from PAUSED.
        a.speed = 0;
        animator.update(obj, 10);
        expect(a.state).toBe(AnimState.RUNNING);
        expect(obj.x).toBe(100);
    });

    test("negative weights: denominator is sum of absolute values", () => {
        // (100*1 + 0*(-0.5)) / (|1|+|-0.5|) = 66.67: negative weight
        // subtracts influence instead of flipping the denominator sign.
        expect(
            mixScalar(
                [
                    [100, 1],
                    [0, -0.5],
                ],
                10,
            ),
        ).toBeCloseTo(200 / 3, 6);
        expect(mixScalar([[100, -1]], 10)).toBe(-100);
        const obj = makeObj();
        const a = new Anim<Obj, string, readonly ["x"]>("a", [
            scalarChannel("x", [[10, 100]], { weight: -1 }),
        ]);
        const animator = new Animator<Obj, string>([a]);
        animator.play("a");
        animator.update(obj, 0);
        expect(obj.x).toBe(-100); // driven, not treated as idle
        animator.stopAll();
        animator.update(obj, 0);
        expect(obj.x).toBe(10);
    });

    test("customLerpChannel: numbers, angles shortest arc, vec2 lerp/slerp", () => {
        const obj = makeObj();
        const ang = new Anim<Obj, string, readonly ["angle"]>("ang", [
            createChannel(
                "angle",
                [
                    [1, 350 as Degrees],
                    [1, 10 as Degrees],
                ],
                {
                    interpolator: lerpAngle,
                    loops: 1,
                },
            ),
        ]);
        const animator = new Animator<Obj, string>([ang]);
        animator.play("ang");
        animator.update(obj, 0.5); // 350 -> 10 shortest arc passes 0, not 180
        expect(Math.abs(obj.angle)).toBeLessThan(1e-9);

        const num = new Anim<Obj, string, readonly ["x"]>("num", [
            createChannel(
                "x",
                [
                    [1, 0],
                    [1, 100],
                ],
                { interpolator: lerpNumber },
            ),
        ]);
        const animator2 = new Animator<Obj, string>([num]);
        animator2.play("num");
        animator2.update(obj, 0.25);
        expect(obj.x).toBe(25);

        // Slerp turns: (1,0) -> (0,1) halfway is diagonal at unit length,
        // where componentwise lerp would shrink to length sqrt(0.5).
        const half = Vec2_spherical_lerp(new Vec2(1, 0), new Vec2(0, 1), 0.5);
        expect(Math.hypot(half.x, half.y)).toBeCloseTo(1, 6);
        expect(half.x).toBeCloseTo(half.y, 6);
        const lerped = Vec2_lerp(new Vec2(1, 0), new Vec2(0, 1), 0.5);
        expect(Math.hypot(lerped.x, lerped.y)).toBeCloseTo(Math.SQRT1_2, 6);
        const posAnim = new Anim<Obj, string, readonly ["pos"]>("p", [
            createChannel(
                "pos",
                [
                    [1, new Vec2(1, 0)],
                    [1, new Vec2(0, 1)],
                ],
                { interpolator: Vec2_spherical_lerp },
            ),
        ]);
        const animator3 = new Animator<Obj, string>([posAnim]);
        animator3.play("p");
        animator3.update(obj, 0.5);
        expect(Math.hypot(obj.pos.x, obj.pos.y)).toBeCloseTo(1, 6);
    });

    test("single clock: seeking anim.time works, channel speed scales eval", () => {
        const obj = makeObj();
        const a = new Anim<Obj, string, readonly ["x"]>("a", [
            scalarChannel(
                "x",
                [
                    [1, 0],
                    [1, 100],
                ],
                { speed: 2 },
            ),
        ]);
        const animator = new Animator<Obj, string>([a]);
        animator.play("a");
        a.time = 0.25; // seek: channel evaluated at 0.5
        animator.update(obj, 0);
        expect(obj.x).toBe(50);
    });

    test("finished finite rewinds when speed flips negative", () => {
        const obj = makeObj();
        const a = new Anim<Obj, string, readonly ["x"]>("a", [
            scalarChannel(
                "x",
                [
                    [1, 0],
                    [1, 100],
                ],
                { loops: 1 },
            ),
        ]);
        const animator = new Animator<Obj, string>([a]);
        animator.play("a");
        animator.update(obj, 2.5);
        expect(a.state).toBe(AnimState.STOPPED);
        expect(obj.x).toBe(10); // base restored
        a.speed = -1;
        animator.update(obj, 0.5); // time 2.5 -> 2.0... still past end? seek back
        a.time = 1.5;
        animator.update(obj, 0.5); // time 1.0, rewinding through poses
        expect(a.state).toBe(AnimState.RUNNING);
        expect(obj.x).toBe(100);
    });

    test("reverse direction + negative speed double-reverses", () => {
        const obj = makeObj();
        const a = new Anim<Obj, string, readonly ["x"]>(
            "a",
            [
                scalarChannel(
                    "x",
                    [
                        [1, 0],
                        [1, 100],
                    ],
                    { direction: "reverse", loops: 1 },
                ),
            ],
            { speed: -1 },
        );
        const animator = new Animator<Obj, string>([a]);
        animator.play("a");
        animator.update(obj, 0.5); // forward progression 0.5
        expect(obj.x).toBe(50);
        animator.update(obj, 2); // past end: done, base
        expect(obj.x).toBe(10);
    });

    test("NaN dt/speed do not poison the clock", () => {
        const obj = makeObj();
        const a = new Anim<Obj, string, readonly ["x"]>("a", [
            scalarChannel("x", [
                [1, 0],
                [1, 100],
            ]),
        ]);
        const animator = new Animator<Obj, string>([a]);
        animator.play("a");
        animator.update(obj, 0.5);
        expect(obj.x).toBe(50);
        animator.update(obj, NaN);
        expect(obj.x).toBe(50);
        a.speed = NaN;
        animator.update(obj, 0.5);
        expect(obj.x).toBe(50);
        a.speed = 1;
        animator.update(obj, 0.5);
        expect(obj.x).toBe(100);
    });

    test("channel speed change is continuous via timeOrigin", () => {
        const obj = makeObj();
        const channel = scalarChannel<Obj, "x">(
            "x",
            [
                [1, 0],
                [1, 100],
            ],
            { speed: 2 },
        );
        const a = new Anim<Obj, string, readonly ["x"]>("a", [channel]);
        const animator = new Animator<Obj, string>([a]);
        animator.play("a");
        animator.update(obj, 0.25); // eval 0.5
        expect(obj.x).toBe(50);
        channel.speed = 0.5; // origin recalculated: eval stays 0.5
        animator.update(obj, 0);
        expect(obj.x).toBe(50);
        animator.update(obj, 1); // anim t=1.25, eval=0.375+0.625=1.0
        expect(obj.x).toBe(100);
        channel.speed = -1;
        animator.update(obj, 0);
        expect(obj.x).toBe(100);
        animator.update(obj, 0.5); // eval 1.0 -> 0.5 rewinding
        expect(obj.x).toBe(50);
    });

    // Characterization of getKeyframe endpoints, written before simplifying
    // it to one dirMul path: every direction x loops combination swept over
    // negative time, loop boundaries, and finite finish. Keyframes are
    // [1s -> 0, 1s -> 100] (duration 2); value null means "done, value not
    // asserted" (reverse finite past the double-reversed end returns the
    // last keyframe without rolling it first).
    test("getKeyframe endpoints: direction x loops sweep", () => {
        const times = [
            -4.5, -4, -3.5, -2.5, -2, -1.5, -0.5, 0, 0.5, 1.5, 2, 2.5, 3.5, 4,
            4.5,
        ];
        // [value, done] per time above.
        const table: Record<
            string,
            Record<string, [number | null, boolean][]>
        > = {
            forward: {
                "1": [
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, false],
                    [50, false],
                    [100, false],
                    [100, true],
                    [100, true],
                    [100, true],
                    [100, true],
                    [100, true],
                ],
                "2": [
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, false],
                    [50, false],
                    [50, false],
                    [0, false],
                    [50, false],
                    [100, false],
                    [100, true],
                    [100, true],
                ],
                Infinity: [
                    [50, false],
                    [0, false],
                    [50, false],
                    [50, false],
                    [0, false],
                    [50, false],
                    [50, false],
                    [0, false],
                    [50, false],
                    [50, false],
                    [0, false],
                    [50, false],
                    [50, false],
                    [0, false],
                    [50, false],
                ],
            },
            reverse: {
                "1": [
                    [null, true],
                    [null, true],
                    [null, true],
                    [null, true],
                    [null, true],
                    [50, false],
                    [50, false],
                    [100, false],
                    [100, false],
                    [50, false],
                    [100, true],
                    [100, true],
                    [100, true],
                    [100, true],
                    [100, true],
                ],
                "2": [
                    [null, true],
                    [null, true],
                    [50, false],
                    [50, false],
                    [0, false],
                    [50, false],
                    [50, false],
                    [100, false],
                    [50, false],
                    [50, false],
                    [100, false],
                    [100, false],
                    [50, false],
                    [100, true],
                    [100, true],
                ],
                Infinity: [
                    [50, false],
                    [0, false],
                    [50, false],
                    [50, false],
                    [0, false],
                    [50, false],
                    [50, false],
                    [100, false],
                    [50, false],
                    [50, false],
                    [100, false],
                    [50, false],
                    [50, false],
                    [100, false],
                    [50, false],
                ],
            },
            pingpong: {
                "1": [
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, false],
                    [50, false],
                    [100, false],
                    [100, true],
                    [100, true],
                    [100, true],
                    [100, true],
                    [100, true],
                ],
                "2": [
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, true],
                    [0, false],
                    [50, false],
                    [50, false],
                    [100, false],
                    [100, false],
                    [50, false],
                    [100, true],
                    [100, true],
                ],
                Infinity: [
                    [50, false],
                    [0, false],
                    [50, false],
                    [50, false],
                    [100, false],
                    [50, false],
                    [50, false],
                    [0, false],
                    [50, false],
                    [50, false],
                    [100, false],
                    [50, false],
                    [50, false],
                    [0, false],
                    [50, false],
                ],
            },
        };
        for (const direction of ["forward", "reverse", "pingpong"] as const) {
            for (const loops of [1, 2, Infinity]) {
                const channel = scalarChannel<Obj, "x">(
                    "x",
                    [
                        [1, 0],
                        [1, 100],
                    ],
                    { direction, loops },
                );
                const expected = table[direction]![String(loops)]!;
                for (let i = 0; i < times.length; i++) {
                    channel.time = times[i]!;
                    const [done, value] = channel.calc();
                    const [wantValue, wantDone] = expected[i]!;
                    expect(done).toBe(wantDone);
                    if (wantValue !== null) expect(value).toBe(wantValue);
                }
            }
        }
    });

    test("getKeyframe re-roll counts across seeks and sign flips", () => {
        // Function keyframes re-roll once per loop-index change, including
        // seeks; reverse crossing t=0 does not re-roll.
        const times = [0, 0.5, 1.5, 2, 2.5, 0.5, -0.5, -1.5, -2, -2.5, 0.5];
        const expectedRolls: Record<string, number[]> = {
            forward: [1, 1, 1, 2, 2, 3, 4, 4, 4, 5, 6],
            reverse: [1, 1, 1, 2, 2, 3, 3, 3, 4, 4, 5],
            pingpong: [1, 1, 1, 2, 2, 3, 4, 4, 4, 5, 6],
        };
        for (const direction of ["forward", "reverse", "pingpong"] as const) {
            let rolls = 0;
            const channel = scalarChannel<Obj, "x">(
                "x",
                [
                    [1, () => ++rolls * 1000],
                    [1, 100],
                ],
                { direction },
            );
            for (let i = 0; i < times.length; i++) {
                channel.time = times[i]!;
                channel.calc();
                expect(rolls).toBe(expectedRolls[direction]![i]!);
            }
        }
    });
});
