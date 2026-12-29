import {
    Color,
    Degrees,
    EventDispatcher,
    EventSubscriptionController,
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
import { isArray, last } from "lib0/array";
import { stringify } from "lib0/json";
import Nova from "../..";
import type { Screen } from "../../app/Screen";
import { Renderer } from "../../rendering/Renderer";
import { RenderModifiers } from "../../rendering/RenderModifiers";
import { BlendMode } from "../../rendering/Shader";
import { Stencil } from "../../rendering/stencil";
import { tsortComps } from "../../utils/tsort";
import {
    allCompKeys,
    AlreadyBoundComp,
    Comp,
    getPropertyDescriptor,
    isCompDescriptor,
    type CompID,
} from "../components/Comp";
import type { Id, TagId } from "../../registry/Id";
import { entityTagContains } from "../../registry/tags";
import { type GameObjEvents } from "./GameObjEvents";
import { type GameObj } from "./GameObjType";
import {
    GameObjVersionManager,
    lastTransformVersion,
    nextTransformVersion,
    nextTreeIndex,
    TRANSFORM_VERSION_MANAGER_SYMBOL,
    transformNeedsUpdate,
    updateLastTransformVersion,
} from "./VersionManager";

/**
 * An entity's type id, Minecraft-style: the one identity an entity carries
 * (`game:enemy`), set at spawn and immutable. There are no per-object tags; tag
 * membership (`#game:hostile`) is defined in the screen's entity-tag registry
 * mapping tags to type ids (see src/registry/tags.ts), so redefining a tag
 * changes `is()` for existing entities at once.
 */
export type EntityTypeID = Id<"nova:entity_type">;

let id = 1;

export class GameObjRaw extends EventDispatcher<GameObjEvents, GameObjRaw> {
    /**
     * The unique id of the game object. Will be null if the object is destroyed
     * (e.g. {@link destroy()} has been called).
     */
    id: number | null;
    readonly GAME: Nova;
    /** Screen this object belongs to (set on root, inherited by children). */
    screen: Screen | undefined;
    name: string | undefined;
    /** Type id set at spawn; tag membership derives from it via the registry. */
    readonly entityType: EntityTypeID;
    constructor(
        game: Nova,
        parent: GameObj,
        id: number,
        comps: Comp[],
        entityType: EntityTypeID = "nova:entity",
    ) {
        super((owner) => owner.isPaused());
        this.GAME = game;
        this.id = id;
        this.entityType = entityType;
        this.screen = parent?.screen;
        try {
            this.parent = parent;
            this.dirtyTransform();
            this.emit("add");
            for (const comp of tsortComps(
                comps,
                (c) => c.id,
                (c) => c.require,
            )) {
                this.use(comp);
            }
        } catch (e) {
            // Failed spawn rolls back: detach, clean up comps already added
            // (in reverse), emit destroy to balance add, rethrow the
            // original error. No zombie is left in the tree.
            try {
                this.destroy();
            } catch {
                // rollback errors never mask the spawn error
            }
            throw e;
        }
    }
    #parent: GameObj | null = null;
    /**
     * Copy-on-write: adding/removing a child replaces the array, so hot loops
     * (update/draw) can index-iterate it with no slice copy and no iterator,
     * and a list being iterated never changes under the loop. Children added
     * during a frame first update next frame.
     */
    #children: readonly GameObj[] = [];
    /** Get all children game objects. */
    get children(): readonly GameObj[] {
        return this.#children;
    }
    /** Get or set the parent game object. */
    set parent(newParent: GameObj) {
        if (this.id === null)
            this.GAME.fatalError("can't re-parent destroyed object");
        if (this.#parent === newParent) return; // noop
        if (this.#parent) {
            const c = this.#parent.#children;
            const i = c.indexOf(this);
            if (i >= 0)
                this.#parent.#children = c.toSpliced(i, 1);
        }
        this.#parent = null;
        if (newParent) {
            this.screen = newParent.screen ?? this.screen;
            const oldPaused = this.isPaused();
            const oldHidden = this.isHidden();
            (this.#parent = newParent).#children = [
                ...newParent.#children,
                this,
            ];
            this.dirtyTransform();
            this.#pausedChanged(oldPaused, this.isPaused());
            this.#hiddenChanged(oldHidden, this.isHidden());
        }
    }
    /** Set the parent game obj with options to keep transformations. */
    setParent(
        newParent: GameObj,
        keepPosition = false,
        keepAngle = false,
        keepScale = false,
    ) {
        if (this.#parent === newParent) return;
        const oldTransform = this.#parent!.#transformMatrix;
        const newTransform = newParent.#transformMatrix;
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
    get parent() {
        return this.#parent!;
    }
    #paused = false;
    #hidden = false;
    /** If the game object should update itself or its children. */
    get paused() {
        return this.#paused;
    }
    set paused(value) {
        const old = this.#paused;
        this.#pausedChanged(old, (this.#paused = value));
    }
    /** If the game object should draw itself or its children. */
    get hidden() {
        return this.#hidden;
    }
    set hidden(value) {
        const old = this.#hidden;
        this.#hiddenChanged(old, (this.#hidden = value));
    }
    #pausedChanged(oldValue: boolean, newValue: boolean) {
        if (oldValue === newValue) return;
        const eventName = newValue ? "pause" : "unpause";
        const recurse = (obj: GameObj, first = false) => {
            obj.emit(eventName);
            if (obj.paused && !first) return;
            const children = obj.children;
            for (let i = 0; i < children.length; i++) recurse(children[i]!);
        };
        recurse(this, true);
    }
    #hiddenChanged(oldValue: boolean, newValue: boolean) {
        if (oldValue === newValue) return;
        const eventName = newValue ? "hide" : "show";
        const recurse = (obj: GameObj, first = false) => {
            obj.emit(eventName);
            if (obj.hidden && !first) return;
            const children = obj.children;
            for (let i = 0; i < children.length; i++) recurse(children[i]!);
        };
        recurse(this, true);
    }
    isPaused(): boolean {
        return this.#paused || (this.#parent?.isPaused() ?? false);
    }
    isHidden(): boolean {
        return this.#hidden || (this.#parent?.isHidden() ?? false);
    }
    /**
     * Add a child. If any comp's init (or a use listener) throws, the child is
     * rolled back entirely and the error propagates.
     *
     * @param comps - The components to add.
     * @param entityType - The child's type id (default "nova:entity").
     * @returns The added game object.
     */
    add<T extends Comp[]>(
        comps: [...T],
        entityType: EntityTypeID = "nova:entity",
    ): GameObj<T> {
        if (this.id === null)
            this.GAME.fatalError("can't add child to destroyed object");
        const obj = new GameObjRaw(this.GAME, this, id++, comps, entityType);
        obj.screen = this.screen;
        return obj as GameObj<T>;
    }
    /**
     * Remove and re-add the game obj, without triggering add / destroy events.
     *
     * @returns The re-added game object.
     */
    readd<T extends GameObj<any>>(obj: T): T {
        const c = this.#children;
        const idx = c.indexOf(obj);
        if (idx >= 0) {
            this.#children = [...c.toSpliced(idx, 1), obj];
        }
        return obj;
    }
    /**
     * Remove this game obj from the scene graph and mark it as permanently
     * destroyed.
     */
    destroy() {
        if (this.id === null) return; // idempotent
        this.parent = null as any;
        this.id = null;
        // Children and comps (reverse dependency order) are all torn down
        // even if one cleanup throws; the first error is rethrown after.
        let firstError: unknown;
        const run = (fn: () => void) => {
            try {
                fn();
            } catch (e) {
                firstError ??= e;
            }
        };
        const children = this.#children;
        this.#children = [];
        for (let i = 0; i < children.length; i++)
            run(() => children[i]!.destroy());
        const comps = this.#compList;
        for (let i = comps.length - 1; i >= 0; i--)
            run(() => this.#removeComp(comps[i]!.id));
        run(() => this.emit("destroy"));
        if (firstError) throw firstError;
    }
    /**
     * Remove and {@link destroy} all children.
     *
     * If a type id or `#tag` is provided, only matching children (see
     * {@link is}) will be destroyed.
     */
    removeAll(tagOrType?: TagId | EntityTypeID) {
        const children = tagOrType ? this.get(tagOrType) : this.#children;
        for (let i = 0; i < children.length; i++) children[i]!.destroy();
    }
    /** If game obj is attached to the scene graph. */
    exists() {
        return this.id !== null && this.#parent !== null;
    }
    /** Check if is an ancestor (recursive parent) of another game object */
    isAncestorOf(obj: GameObj): boolean {
        const parent = obj.parent;
        return parent ? parent === this || this.isAncestorOf(parent) : false;
    }
    /**
     * Get all descendants matching a type id or `#tag` (see {@link is}).
     *
     * @param recurse - Whether to recurse into children.
     */
    get(tagOrType: TagId | EntityTypeID, recurse = false): GameObj[] {
        const out: GameObj[] = [];
        const children = this.#children;
        for (let i = 0; i < children.length; i++) {
            const c = children[i]!;
            if (c.is(tagOrType)) out.push(c);
            if (recurse) out.push(...c.get(tagOrType, recurse));
        }
        return out;
    }
    /** All descendants (optionally including self) with a component. */
    getByComp(id: CompID, recurse = true): GameObj[] {
        const out: GameObj[] = [];
        const children = this.#children;
        for (let i = 0; i < children.length; i++) {
            const c = children[i]!;
            if (c.has(id)) out.push(c);
            if (recurse) out.push(...c.getByComp(id, recurse));
        }
        return out;
    }
    #drawLayerIndex!: number;
    #layerIndex!: number;
    /**
     * Update this game object and all children game objects.
     *
     * @param dt - The time delta since the last update
     */
    update(dt: number) {
        if (this.paused) return;
        this.emit("update", dt);
        this.#drawLayerIndex =
            this.#layerIndex ??
            (this.#parent
                ? this.#parent.#drawLayerIndex
                : /*this.GAME.layers.defaultIndex*/ 0);
        const children = this.#children;
        for (let i = 0; i < children.length; i++) children[i]!.update(dt);
        const comps = this.#compList;
        for (let i = 0; i < comps.length; i++) comps[i]!.update(dt);
        // TODO: sync appearance to meshes
    }
    fixedTick(dt: number) {
        if (this.paused) return;
        this.emit("fixedupdate", dt);
        const children = this.#children;
        for (let i = 0; i < children.length; i++) children[i]!.fixedTick(dt);
        const comps = this.#compList;
        for (let i = 0; i < comps.length; i++) comps[i]!.fixedTick(dt);
    }
    /**
     * Draw this game object only using the components and the draw handlers,
     * don't recurse into children
     */
    drawSelf(renderer: Renderer) {
        const comps = this.#compList;
        for (let i = 0; i < comps.length; i++) comps[i]!.draw(renderer);
        this.emit("draw", renderer);
    }
    static #compareDrawOrder(o1: GameObj, o2: GameObj): number {
        return (
            o1.#drawLayerIndex - o2.#drawLayerIndex ||
            (o1.zIndex ?? 0) - (o2.zIndex ?? 0)
        );
    }
    /** Scratch for drawTree, reused across frames instead of allocating. */
    #drawObjects: GameObj[] = [];
    /** Draw this game object and all children, and sort on layer and z-index */
    drawTree(renderer: Renderer) {
        if (this.hidden) return;
        // Transform watermark (see VersionManager): snapshot the newest
        // stamp before the pass, advance past it only when the outermost
        // pass finishes, so moves made during drawing stay dirty.
        const tvm = this.#tvm();
        const outermost = tvm.passDepth === 0;
        const through = lastTransformVersion(tvm);
        tvm.passDepth++;
        try {
            this.#drawTree(renderer);
        } finally {
            tvm.passDepth--;
            if (outermost) updateLastTransformVersion(tvm, through);
        }
    }
    #drawTree(renderer: Renderer) {
        this.#transformTree(renderer, false);
        const objects = this.#drawObjects;
        objects.length = 0;
        const children = this.#children;
        for (let i = 0; i < children.length; i++) {
            const c = children[i]!;
            if (!c.hidden) c.#collect(objects);
        }
        objects.sort(GameObjRaw.#compareDrawOrder);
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
                    renderer.transform = obj.#parent!.#transformMatrix;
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
    /** Gather debug info of entity type and all comps */
    inspect(): string[] {
        const lines: string[] = [];
        for (const { 0: id, 1: comp } of this.#compStates) {
            const c = comp.inspect();
            if (c) {
                lines.push(`${id}: ${c}`);
            } else {
                lines.push(id);
            }
        }
        lines.push("");
        lines.push(`type: ${this.entityType}`);
        return lines;
    }
    /** Draw debug info in inspect mode */
    drawInspect(renderer: Renderer) {
        if (this.hidden) return;
        const children = this.#children;
        for (let i = 0; i < children.length; i++)
            children[i]!.drawInspect(renderer);
        this.emit("drawinspect", renderer);
    }
    #transformVersion = 0;
    #treeIndex = 0;
    #tvm(): GameObjVersionManager {
        // Lazy so a bare-bones game object (tests) still gets one manager.
        return (this.GAME[TRANSFORM_VERSION_MANAGER_SYMBOL] ??=
            new GameObjVersionManager());
    }
    /**
     * Stamp this object as moved, so the next draw pass recomputes its matrix
     * (see VersionManager). The pos/angle/scale/skew setters call this; call it
     * yourself after mutating pos.x / scale.y in place. (Body entities need
     * not: their shared pos storage reports writes.)
     */
    dirtyTransform() {
        this.#transformVersion = nextTransformVersion(this.#tvm());
    }
    #transformTree(renderer: Renderer, parentUpdated: boolean) {
        const tvm = this.#tvm();
        const updateNeeded =
            parentUpdated || transformNeedsUpdate(tvm, this.#transformVersion);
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
        const children = this.#children;
        for (let i = 0; i < children.length; i++)
            children[i]!.#transformTree(renderer, updateNeeded);
        renderer.popTransform();
    }
    #collect(objects: GameObj[]) {
        objects.push(this);
        if (this.stencil !== Stencil.NONE) return;
        const children = this.#children;
        for (let i = 0; i < children.length; i++) {
            const c = children[i]!;
            if (!c.hidden) c.#collect(objects);
        }
    }
    #compStates = new Map<CompID, AlreadyBoundComp>();
    /** Copy-on-write like #children, for allocation-free hot iteration. */
    #compList: readonly AlreadyBoundComp[] = [];
    /**
     * Per-comp teardown, in the order it must run: `registered` cleanups (event
     * subscriptions made during init) and `props` (deleting the fields copied
     * onto the entity, named in propNames). comp.cleanup() itself runs before
     * both, while its fields are still on the entity.
     */
    #cleanups: Record<
        CompID,
        {
            propNames: (string | symbol)[];
            props: (() => void)[];
            registered: (() => void)[];
        }
    > = {};
    #onCurrentCompCleanups: ((gc: () => void) => void)[] = [];
    /**
     * Reject a comp whose fields would collide with existing entity properties,
     * before anything is mutated. `ignoreCompID` is the comp being replaced:
     * its props are about to be deleted, so reusing their names is fine.
     */
    #preflightComp(comp: Comp, ignoreCompID?: CompID) {
        const ignored = ignoreCompID
            ? this.#cleanups[ignoreCompID]?.propNames
            : undefined;
        for (const name of allCompKeys(comp)) {
            if (isCompDescriptor(name) || ignored?.includes(name)) continue;
            if (name in this) {
                const originalComp = this.#compStates
                    .values()
                    .find((c) => c.id !== ignoreCompID && name in c)?.id;
                this.GAME.fatalError(
                    originalComp
                        ? `while adding comp ${stringify(comp.id)}: duplicate property ${stringify(name)} originally added by comp ${stringify(originalComp)}`
                        : `illegal property ${stringify(name)} on comp ${stringify(comp.id)}`,
                );
            }
        }
    }
    #addComp(comp: AlreadyBoundComp) {
        const compID = comp.id;
        this.#preflightComp(comp);
        this.#compStates.set(compID, comp);
        this.#compList = [...this.#compList, comp];
        const gc: (typeof this.#cleanups)[CompID] = (this.#cleanups[compID] = {
            propNames: [],
            props: [],
            registered: [],
        });
        let initCompleted = false;
        let useEmitted = false;
        try {
            for (const name of new Set(allCompKeys(comp))) {
                const property = getPropertyDescriptor(comp, name);
                if (!property) continue;
                if (typeof property.value === "function") {
                    // Bind methods to this, not the comp; this is what
                    // turns Comp --> AlreadyBoundComp.
                    // @ts-expect-error
                    comp[name] = comp[name].bind(this);
                }
                if (property.get || property.set) {
                    Reflect.defineProperty(comp, name, {
                        get: property.get?.bind(this),
                        set: property.set?.bind(this),
                        configurable: true,
                        enumerable: property.enumerable,
                    });
                }
                if (!isCompDescriptor(name)) {
                    // Assign comp fields to this
                    Reflect.defineProperty(this, name, {
                        // @ts-ignore
                        get: () => comp[name],
                        // @ts-ignore
                        set: (val) => (comp[name] = val),
                        configurable: true,
                        enumerable: property.enumerable,
                    });
                    gc.propNames.push(name);
                    gc.props.push(() => delete this[name as keyof this]);
                }
            }
            this.#onCurrentCompCleanups.push((e: any) => {
                gc.registered.push(e);
            });
            try {
                comp.init();
            } finally {
                this.#onCurrentCompCleanups.pop();
            }
            initCompleted = true;
            useEmitted = true;
            this.emit("use", compID);
        } catch (e) {
            // Roll back a failed use: no comp, no props, no subscriptions
            // left behind. cleanup() runs only if init completed (a comp
            // whose init threw is torn down via its registered cleanups);
            // unuse is emitted only to balance a use that was emitted, so
            // ComponentSystems can undo a partial add.
            try {
                this.#removeComp(compID, {
                    cleanup: initCompleted,
                    emitUnuse: useEmitted,
                });
            } catch {
                // rollback errors never mask the original error
            }
            throw e;
        }
    }
    /**
     * Teardown order, so cleanup sees its own fields: the comp leaves the comp
     * list first (has(id) is already false, recursive unuse is a no-op), then
     * "unuse" fires while fields are still present (systems remove their
     * per-entity state, e.g. the physics body), then comp.cleanup() with fields
     * still present, then subscriptions made during init are stopped, and only
     * then are the fields deleted. Every step runs even if an earlier one
     * throws; first error rethrows.
     */
    #removeComp(
        id: CompID,
        options: { cleanup?: boolean; emitUnuse?: boolean } = {},
    ) {
        const comp = this.#compStates.get(id);
        if (!comp) return;
        this.#compStates.delete(id);
        this.#compList = this.#compList.filter((c) => c !== comp);
        const gc = this.#cleanups[id];
        delete this.#cleanups[id];
        let firstError: unknown;
        const run = (fn: () => void) => {
            try {
                fn();
            } catch (e) {
                firstError ??= e;
            }
        };
        if (options.emitUnuse ?? true) run(() => this.emit("unuse", id));
        if (options.cleanup ?? true) run(() => comp.cleanup());
        if (gc) {
            for (let i = 0; i < gc.registered.length; i++)
                run(() => gc.registered[i]!());
            for (let i = 0; i < gc.props.length; i++) run(() => gc.props[i]!());
        }
        if (firstError) throw firstError;
    }
    #checkDependencies(newlyAddedComp: Comp) {
        for (const required of newlyAddedComp.require) {
            if (required === newlyAddedComp.id) continue;
            if (!this.#compStates.has(required)) {
                // TODO: auto-add if it's allowed?
                this.GAME.fatalError(
                    `can't add ${stringify(newlyAddedComp.id)}: ${stringify(required)} is required but not yet added`,
                );
            }
        }
    }
    #checkDependents(id: CompID) {
        const comps = this.#compList;
        for (let i = 0; i < comps.length; i++) {
            const comp = comps[i]!;
            if (comp.require && comp.require.includes(id)) {
                this.GAME.fatalError(
                    `can't remove ${stringify(id)}: it is required by ${stringify(comp.id)}`,
                );
            }
        }
    }
    /**
     * Add a component.
     *
     * @example
     *     ```js
     *     const obj = game.root.add([sprite("bean")]);
     *
     *     // Add opacity
     *     obj.use(opacity(0.5));
     *     ```;
     */
    use<T extends Comp>(comp: T): asserts this is GameObj<T> {
        if (this.id === null)
            this.GAME.fatalError("can't use comp on destroyed object");
        if (!comp || typeof comp !== "object" || !comp.id) {
            this.GAME.fatalError(`invalid comp type "${typeof comp}"`);
        }
        // Validate before touching the comp being replaced, so a comp that
        // cannot be added at all leaves the entity exactly as it was.
        // Replacement itself is not atomic: if the new comp's init throws,
        // the old comp (already cleaned up) is gone and the entity simply
        // has no comp under that id -- no zombie either way.
        this.#checkDependencies(comp);
        this.#preflightComp(comp, comp.id);
        if (this.has(comp.id)) {
            this.#removeComp(comp.id);
        }
        this.#addComp(comp);
    }
    /**
     * Remove a component by id.
     *
     * @example
     *     ```js
     *     // Remove sprite component
     *     obj.unuse("nova:sprite");
     *     ```;
     */
    unuse(id: CompID) {
        if (!this.has(id)) return;
        this.#checkDependents(id);
        this.#removeComp(id);
    }
    /**
     * Check if game object has a certain component.
     *
     * @example
     *     ```js
     *     // Check if game object has the nova:sprite component
     *     if (obj.has("nova:sprite")) {
     *         game.debug.log("has nova:sprite component");
     *     }
     *
     *     // Check if game object has tags
     *     obj.has(["nova:sprite", "nova:area"]); // true if obj has both components, false otherwise
     *     obj.has(["nova:sprite", "nova:area"], false); // false if obj has neither component, true otherwise
     *     ```;
     *
     * @param compList - The component id(s) to check.
     * @param all - Whether to return true if the object has all the components
     *   (true, the default), or if the object has any of the components
     *   (false).
     */
    has(compList: CompID | CompID[], all = true): boolean {
        if (isArray(compList)) {
            return compList[all ? "every" : "some"]((c) => this.has(c));
        }
        return this.#compStates.has(compList);
    }
    /**
     * Get state for a specific comp.
     *
     * @param id - The component id.
     */
    c(id: CompID): Comp | null {
        return this.#compStates.get(id) ?? null;
    }
    /**
     * Whether this entity matches a type id or a `#tag`.
     *
     * A plain id checks the entity's own type (`is("game:enemy")`); a
     * `#`-prefixed id checks tag membership in the screen's entity-tag registry
     * (`is("#game:hostile")`), resolved from the type id on every call --
     * entities carry no tags of their own, so redefining a tag
     * (screen.defineTag) changes the answer for existing entities at once.
     *
     * @param all - With an array: true (default) requires every entry to match,
     *   false requires any.
     */
    is(
        tagOrType: TagId | EntityTypeID | (TagId | EntityTypeID)[],
        all = true,
    ): boolean {
        if (isArray(tagOrType)) {
            return tagOrType[all ? "every" : "some"]((t) => this.is(t));
        }
        if (tagOrType.startsWith("#")) {
            return this.screen
                ? entityTagContains(
                      this.screen.entityTags,
                      tagOrType as TagId,
                      this.entityType,
                  )
                : false;
        }
        return this.entityType === tagOrType;
    }
    /**
     * Register an event handler.
     *
     * @param event - The event name.
     * @param action - The action to run when event is triggered.
     */
    on<N extends keyof GameObjEvents>(
        name: N,
        action: (arg: GameObjEvents[N]) => void,
    ): EventSubscriptionController<this> {
        const c = super.on(name, action.bind(this));
        c.owner = this;
        last(this.#onCurrentCompCleanups)?.(c.stop);
        return c as EventSubscriptionController<this>;
    }
    emit<N extends keyof GameObjEvents>(
        name: N & (GameObjEvents[N] extends void ? N : never),
    ): void;
    emit<N extends keyof GameObjEvents>(name: N, arg: GameObjEvents[N]): void;
    emit(name: string, arg?: any): void {
        super.emit(name as any, arg);
        // Forward to the owning screen as [arg, obj], matching ScreenEvents
        // (WithObject<GameObjEvents>) so screen.onF("use", compID, obj => ...)
        // filters on the arg and receives the object. Suspended screens'
        // objects do not tick, so they emit nothing while suspended.
        this.screen?.emit(name as any, [arg, this] as any);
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
