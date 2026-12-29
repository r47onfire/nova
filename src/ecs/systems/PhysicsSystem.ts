import {
    Body,
    BVHTree,
    deg2rad,
    Degrees,
    monkeypatch,
    rad2deg,
    Radians,
    Vec2,
    Vec2_copy,
    World,
} from "@r47onfire/game-math";
import { BodyComp } from "../components/BodyComp";
import { GameObj } from "../entity/GameObjType";
import { ComponentSystem } from "./System";

/**
 * A Vec2 whose x/y writes report back. While a body is attached this is the
 * single shared position storage for entity and body (entity.pos === body.pos),
 * so writes from either side -- user teleport, body.setTransform, the solver's
 * pos.x += -- are seen by both with no per-frame copying, and every write
 * dirties the entity transform / bumps the body broadphase version. Setters
 * write the closure storage directly and never call the other side's setter, so
 * there is no sync loop to guard against.
 */
const syncedVec2 = (x: number, y: number, onChange: () => void): Vec2 => {
    let xValue = x;
    let yValue = y;
    const vec = new Vec2(x, y);
    Object.defineProperties(vec, {
        x: {
            get: () => xValue,
            set: (value: number) => {
                if (value !== xValue) {
                    xValue = value;
                    onChange();
                }
            },
            configurable: true,
            enumerable: true,
        },
        y: {
            get: () => yValue,
            set: (value: number) => {
                if (value !== yValue) {
                    yValue = value;
                    onChange();
                }
            },
            configurable: true,
            enumerable: true,
        },
    });
    return vec;
};

/**
 * Owns a game-math World for a screen and the bodies of every entity with
 * nova:body. Steps on fixed tick. Entity pos/angle and body pos/theta are
 * monkeypatch()ed accessors over one shared storage (see syncedVec2), so
 * teleporting either side moves both, immediately; cleanup restores plain
 * fields on both, holding the final values. Angles are radians on both sides.
 * Scale/skew are not synced, and body pos is world space: keep body entities
 * under an untransformed parent (normally root).
 */
export class PhysicsSystem extends ComponentSystem<BodyComp> {
    readonly world: World<GameObj>;
    #bodyCount = 0;
    #restores = new Map<GameObj, (() => void)[]>();
    constructor(gravity = new Vec2(0, 980)) {
        super("nova:body");
        this.world = new World({
            gravity: new Vec2(gravity.x, gravity.y),
            dynamicBroadphase: new BVHTree(),
            staticBroadphase: new BVHTree(),
        });
    }
    /** Entities with a live body in this system (manual bodies excluded). */
    get bodyCount() {
        return this.#bodyCount;
    }
    override beforeFixedTick(dt: number) {
        this.world.step(dt);
    }
    /** Add a manual body to the world; not synced to any entity. */
    addBody(body: Body<GameObj>) {
        return this.world.addBody(body);
    }
    removeBody(body: Body<GameObj>) {
        this.world.removeBody(body);
    }
    override add(obj: GameObj<BodyComp>) {
        // Angle in closure is stored in radians, to make the Body accesses faster
        let angle = deg2rad(obj.angle);
        const onChange = () => {
            obj.dirtyTransform();
            body?.bumpVersion();
        };
        const pos = syncedVec2(obj.pos.x, obj.pos.y, onChange);
        const setAngle = (value: Radians) => {
            if (value !== angle) {
                angle = value;
                onChange();
            }
        };
        const body = new Body(obj.shape, {
            ...obj.bodyOptions,
            pos,
            angle,
            userData: obj,
        });
        // monkeypatch() (game-math) installs the accessors and returns
        // restorers; watch() alone cannot do this -- it only intercepts
        // assignment, cannot transform deg<->rad, and cannot keep
        // entity.pos === body.pos identity over the shared storage.
        const restores = [
            monkeypatch(obj, "pos", () => ({
                get: () => pos,
                set: (p: Vec2) => Vec2_copy(p, pos),
            })),
            monkeypatch(obj, "angle", () => ({
                get: () => rad2deg(angle),
                set: (a: Degrees) => setAngle(deg2rad(a)),
            })),
            monkeypatch(body, "pos", () => ({
                get: () => pos,
                set: (p: Vec2) => Vec2_copy(p, pos),
            })),
            monkeypatch(body, "theta", () => ({
                get: () => angle,
                set: setAngle,
            })),
        ];
        this.#restores.set(obj, restores);
        try {
            this.addBody(body);
        } catch (e) {
            this.#restore(obj, body);
            throw e;
        }
        obj.body = body;
        this.#bodyCount++;
    }
    override remove(obj: GameObj<BodyComp>) {
        const body = obj.body;
        if (!body) return;
        this.world.removeBody(body);
        this.#restore(obj, body);
        obj.body = undefined;
        this.#bodyCount--;
    }
    /** Unpatch entity/body accessors, leaving final values in plain fields. */
    #restore(obj: GameObj<BodyComp>, body: Body<GameObj>) {
        const x = obj.pos.x;
        const y = obj.pos.y;
        const angle = obj.angle;
        const restores = this.#restores.get(obj) ?? [];
        this.#restores.delete(obj);
        for (let i = restores.length - 1; i >= 0; i--) restores[i]!();
        // Restoring exposes Bone's prototype pos/angle again; assigning
        // through them copies the final values in (and dirties transform).
        obj.pos = new Vec2(x, y);
        obj.angle = angle;
        body.pos = new Vec2(x, y);
        body.theta = deg2rad(angle);
    }
}
