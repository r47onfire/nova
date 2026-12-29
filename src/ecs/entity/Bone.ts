import {
    Color,
    Degrees,
    Mat23,
    Mat23_copyFrom,
    Mat23_getRotation,
    Mat23_getScale,
    Mat23_inverse,
    Mat23_rotateSelf,
    Mat23_scaleSelfV,
    Mat23_skewSelfV,
    Mat23_transformPointV_m,
    Mat23_translateSelfV,
    Vec2,
    Vec2_copy,
    Vec2_invScale,
    Vec2_scale_m,
} from "@r47onfire/game-math";
import type Nova from "../..";
import { Renderer } from "../../rendering/Renderer";
import { RenderModifiers } from "../../rendering/RenderModifiers";
import { BlendMode } from "../../rendering/Shader";
import { Stencil } from "../../rendering/stencil";
import { Comp } from "../components/Comp";
import { EntityTypeID, GameObjRaw } from "./GameObj";
import { GameObj } from "./GameObjType";
import {
    lastTransformVersion,
    nextTreeIndex,
    transformNeedsUpdate,
    updateLastTransformVersion,
} from "./VersionManager";

/**
 * A transformable, renderable entity: pos/angle/scale/skew, render modifiers,
 * stencil, z-index, and the draw/transform tree walks. This is the default
 * concrete entity -- spawn()/add() make Bones. Actor extends Bone with
 * model/animation and may only sit directly under the root. Children are always
 * Bones or Actors, so traversal casts are safe.
 */
export class Bone extends GameObjRaw {
    constructor(
        game: Nova,
        parent: GameObj,
        id: number,
        comps: Comp[] = [],
        entityType: EntityTypeID = "nova:entity",
        isActor = false,
    ) {
        super(game, parent, id, entityType, isActor);
        // After field initializers: comp init sees pos/angle/mod.
        this.initComps(comps);
    }
    protected override makeChild(
        comps: Comp[],
        entityType: EntityTypeID,
    ): GameObjRaw {
        return new Bone(
            this.GAME,
            this as GameObj,
            GameObjRaw.nextId(),
            comps,
            entityType,
        );
    }
    /** Set the parent, optionally keeping world position/angle/scale. */
    override setParent(
        newParent: GameObj,
        keepPosition = false,
        keepAngle = false,
        keepScale = false,
    ) {
        if (this.parent === newParent) return;
        const oldTransform = (this.parent as Bone).#transformMatrix;
        const newTransform = (newParent as Bone).#transformMatrix;
        if (keepPosition) {
            const p = this.pos;
            Mat23_transformPointV_m(oldTransform, p, p);
            Mat23_transformPointV_m(Mat23_inverse(newTransform), p, p);
        }
        if (keepAngle) {
            this.angle = (this.angle +
                Mat23_getRotation(newTransform) -
                Mat23_getRotation(oldTransform)) as Degrees;
        }
        if (keepScale) {
            const s = this.scale;
            Vec2_scale_m(
                s,
                Vec2_invScale(
                    Mat23_getScale(oldTransform),
                    Mat23_getScale(newTransform),
                ),
                s,
            );
        }
        this.parent = newParent;
    }
    /** Draw this object only (components + draw handlers), no children. */
    drawSelf(renderer: Renderer) {
        const comps = this.compList;
        for (let i = 0; i < comps.length; i++) comps[i]!.draw(renderer);
        this.emit("draw", renderer);
    }
    static #compareDrawOrder(o1: Bone, o2: Bone): number {
        return (
            o1.drawLayerIndex - o2.drawLayerIndex ||
            (o1.zIndex ?? 0) - (o2.zIndex ?? 0)
        );
    }
    /** Scratch for drawTree, reused across frames instead of allocating. */
    #drawObjects: Bone[] = [];
    /** Draw this object and all children, sorted on layer and z-index. */
    drawTree(renderer: Renderer) {
        if (this.hidden) return;
        // Transform watermark (see VersionManager): snapshot the newest
        // stamp before the pass, advance past it only when the outermost
        // pass finishes, so moves made during drawing stay dirty.
        const tvm = this.tvm();
        const through = lastTransformVersion(tvm);
        tvm.passDepth++;
        try {
            this.#drawTree(renderer);
        } finally {
            if (--tvm.passDepth === 0) updateLastTransformVersion(tvm, through);
        }
    }
    #drawTree(renderer: Renderer) {
        this.#transformTree(renderer, false);
        const objects = this.#drawObjects;
        objects.length = 0;
        const children = this.children;
        for (let i = 0; i < children.length; i++) {
            const c = children[i]! as Bone;
            if (!c.hidden) c.#collect(objects);
        }
        objects.sort(Bone.#compareDrawOrder);
        const stencil = this.stencil;
        if (stencil !== Stencil.NONE) {
            renderer.drawStenciled(
                stencil,
                () => {
                    renderer.pushMatrix(this.#transformMatrix);
                    this.drawSelf(renderer);
                    renderer.popTransform();
                },
                () => {
                    renderer.pushTransform();
                    for (let i = 0; i < objects.length; i++) {
                        const o = objects[i]!;
                        renderer.transform = o.#transformMatrix;
                        o.drawSelf(renderer);
                    }
                    renderer.popTransform();
                },
            );
        } else {
            renderer.pushMatrix(this.#transformMatrix);
            this.drawSelf(renderer);
            // TODO: handle layers here
            for (let i = 0; i < objects.length; i++) {
                const obj = objects[i]!;
                if (obj.stencil !== Stencil.NONE) {
                    renderer.transform = (obj.parent as Bone).#transformMatrix;
                    obj.drawTree(renderer);
                } else {
                    renderer.transform = obj.#transformMatrix;
                    obj.drawSelf(renderer);
                }
            }
            renderer.popTransform();
        }
    }
    #transformMatrix = new Mat23();
    get transform(): Readonly<Mat23> {
        return this.#transformMatrix;
    }
    set transform(m: Mat23) {
        Mat23_copyFrom(this.#transformMatrix, m);
    }
    #treeIndex = 0;
    #transformTree(renderer: Renderer, parentUpdated: boolean) {
        const tvm = this.tvm();
        const updateNeeded =
            parentUpdated || transformNeedsUpdate(tvm, this.transformVersion);
        renderer.pushTransform();
        if (updateNeeded) {
            const t = renderer.transform;
            // this.pos/this.angle, not the private fields: a body comp
            // monkeypatches those accessors over shared storage.
            Mat23_translateSelfV(t, this.pos);
            Mat23_rotateSelf(t, this.angle);
            Mat23_scaleSelfV(t, this.#scale);
            Mat23_skewSelfV(t, this.#skew);
            Mat23_copyFrom(this.#transformMatrix, t);
        } else {
            renderer.transform = this.#transformMatrix;
        }
        this.#treeIndex = nextTreeIndex(tvm);
        const children = this.children;
        for (let i = 0; i < children.length; i++)
            (children[i]! as Bone).#transformTree(renderer, updateNeeded);
        renderer.popTransform();
    }
    #collect(objects: Bone[]) {
        objects.push(this);
        if (this.stencil !== Stencil.NONE) return;
        const children = this.children;
        for (let i = 0; i < children.length; i++) {
            const c = children[i]! as Bone;
            if (!c.hidden) c.#collect(objects);
        }
    }
    mod: Omit<RenderModifiers, "tex"> = {
        color: new Color(255, 255, 255),
        opacity: 1,
        shader: undefined,
        blend: BlendMode.NORMAL,
        uniforms: {},
        fixed: false,
    };
    stencil = Stencil.NONE;
    #pos = new Vec2(0);
    get pos() {
        return this.#pos;
    }
    set pos(p) {
        Vec2_copy(p, this.#pos);
        this.dirtyTransform();
    }
    zIndex = 0;
    #scale = new Vec2(1);
    get scale() {
        return this.#scale;
    }
    set scale(s) {
        Vec2_copy(s, this.#scale);
        this.dirtyTransform();
    }
    #angle = 0 as Degrees;
    get angle() {
        return this.#angle;
    }
    set angle(a) {
        this.#angle = a;
        this.dirtyTransform();
    }
    #skew = new Vec2(0);
    get skew() {
        return this.#skew;
    }
    set skew(s) {
        Vec2_copy(s, this.#skew);
        this.dirtyTransform();
    }
}
