import { describe, expect, test } from "bun:test";
import Nova from "../src";
import { Comp } from "../src/ecs/components/Comp";
import { GameObjRaw } from "../src/ecs/entity/GameObj";
import {
    GameObjVersionManager,
    TRANSFORM_VERSION_MANAGER_SYMBOL,
} from "../src/ecs/entity/VersionManager";
import { ButtonDetector } from "../src/input/ButtonDetector";

const DUMMY_GAME = {
    emit(name, arg = undefined) {},
    [TRANSFORM_VERSION_MANAGER_SYMBOL]: new GameObjVersionManager(),
} satisfies Partial<Nova> as Nova;

class Counter extends Comp {
    updates = 0;
    constructor() {
        super("test:counter");
    }
    update() {
        this.updates++;
    }
}

describe("hot loop iteration", () => {
    test("children added during update first update next frame", () => {
        const root = new GameObjRaw(DUMMY_GAME, null as any, 0, [], []);
        const counter = new Counter();
        let added = false;
        class Adder extends Comp {
            constructor() {
                super("test:adder");
            }
            update() {
                if (!added) {
                    added = true;
                    root.add([counter], []);
                }
            }
        }
        root.add([new Adder()], []);
        root.update(0);
        expect(counter.updates).toBe(0);
        root.update(0);
        expect(counter.updates).toBe(1);
    });

    test("children list is a snapshot, replaced on mutation", () => {
        const root = new GameObjRaw(DUMMY_GAME, null as any, 0, [], []);
        const before = root.children;
        const child = root.add([], []);
        expect(root.children).not.toBe(before);
        expect(before.length).toBe(0);
        expect(root.children).toEqual([child]);
        child.destroy();
        expect(root.children.length).toBe(0);
    });

    test("button combos still press and release", () => {
        const detector = new ButtonDetector<"test:jump" | "test:dash">();
        detector.bind("test:jump", ["key/space"]);
        detector.bind("test:dash", [["key/shift", "key/space"]]);
        detector.send("key/space", 1);
        expect(detector.result[0]).toEqual(["test:jump"]);
        detector.reset();
        detector.send("key/space", 0);
        expect(detector.result[1]).toEqual(["test:jump"]);
        detector.reset();
        detector.send("key/shift", 1);
        detector.send("key/space", 1);
        expect(detector.result[0]).toEqual(["test:dash"]);
        expect(detector.values.get("test:dash")).toBe(1);
        detector.reset();
        detector.send("key/space", 0);
        expect(detector.result[1]).toEqual(["test:dash"]);
        // Rebinding clears the old combo.
        detector.bind("test:dash", ["key/w"]);
        detector.reset();
        detector.send("key/space", 1);
        expect(detector.result[0]).toEqual(["test:jump"]);
        detector.reset();
        detector.send("key/w", 1);
        expect(detector.result[0]).toEqual(["test:dash"]);
    });
});
