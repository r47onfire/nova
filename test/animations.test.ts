import { describe, expect, test } from "bun:test";
import { Vec2 } from "@r47onfire/game-math";
import {
    Anim,
    Animator,
    indexChannel,
    relativeAdd,
    scalarChannel,
    vec2Channel,
    relativeVec2Add,
    mixScalar,
    mixScalarRemainder,
    scalarRemainderMixer,
    smoothingSetterMixer,
    scalarSetter,
} from "../src/animations/index";

type Obj = { x: number; frame: number; pos: Vec2 };
const makeObj = (): Obj => ({ x: 10, frame: 0, pos: new Vec2(100, 50) });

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
});
