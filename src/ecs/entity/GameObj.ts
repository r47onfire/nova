import {
    Color,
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
import type { Id } from "../../registry/Id";
import { type GameObjEvents } from "./GameObjEvents";
import { type GameObj } from "./GameObjType";
import {
    nextTransformVersion,
    nextTreeIndex,
    TRANSFORM_VERSION_MANAGER_SYMBOL,
    transformNeedsUpdate,
} from "./VersionManager";

/**
 * A per-object label. Plain id, no `#`: the `#namespace:path` spelling is
 * reserved for registry tag sets (see src/registry/tags.ts).
 */
export type Tag = Id<"nova:tag">;

let id = 1;

export class GameObjRaw extends EventDispatcher<GameObjEvents, GameObjRaw> {
    /**
     * The unique id of the game object. Will be null if the object is destroyed
     * (e.g. {@link destroy()} has been called).
     */
    id: number | null;
    readonly GAME: Nova;
    name: string | undefined;
    constructor(
        game: Nova<any, any, any>,
        parent: GameObj,
        id: number,
        comps: Comp[],
        tags: Tag[],
    ) {
        super((owner) => owner.isPaused());
        this.GAME = game;
        this.id = id;
        this.parent = parent;
        this.emit("add");
        for (const comp of tsortComps(
            comps,
            (c) => c.id,
            (c) => c.require,
        )) {
            this.use(comp);
        }
        for (const tag of tags) {
            this.tag(tag);
        }
    }
    #parent!: GameObj | null;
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
                this.#parent.#children = c.slice(0, i).concat(c.slice(i + 1));
        }
        if (newParent) {
            const oldPaused = this.isPaused();
            const oldHidden = this.isHidden();
            (this.#parent = newParent).#children = [
                ...newParent.#children,
                this,
            ];
            this.#dirtyTransform();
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
            this.angle +=
                Mat23_getRotation(newTransform) -
                Mat23_getRotation(oldTransform);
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
     * Add a child.
     *
     * @param comps - The components to add.
     * @param tags - The tags to add.
     * @returns The added game object.
     */
    add<T extends Comp[]>(comps: [...T], tags: Tag[]): GameObj<T> {
        if (this.id === null)
            this.GAME.fatalError("can't add child to destroyed object");
        return new GameObjRaw(this.GAME, this, id++, comps, tags) as GameObj<T>;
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
            this.#children = [...c.slice(0, idx), ...c.slice(idx + 1), obj];
        }
        return obj;
    }
    /**
     * Remove this game obj from the scene graph and mark it as permanently
     * destroyed.
     */
    destroy() {
        this.parent = null as any;
        this.id = null;
        const children = this.#children;
        this.#children = [];
        for (let i = 0; i < children.length; i++) children[i]!.destroy();
        const comps = this.#compList;
        for (let i = 0; i < comps.length; i++) this.#removeComp(comps[i]!.id);
        this.emit("destroy");
    }
    /**
     * Remove and {@link destroy} all children.
     *
     * If tag is provided, only the children with that tag will be destroyed.
     */
    removeAll(tag?: Tag) {
        const children = tag ? this.get(tag) : this.#children;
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
     * Get a list of all game objs with certain tag.
     *
     * @param tag - The tag to get.
     * @param recurse - Whether to recurse into children.
     */
    get(tag: Tag, recurse = false): GameObj[] {
        return this.#children.flatMap((c) => {
            const children = recurse ? c.get(tag, recurse) : [];
            return c.is(tag) ? [c, ...children] : children;
        });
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
    /** Gather debug info of all comps and tags */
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
        lines.push(...this.#tags);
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
    #dirtyTransform() {
        this.#transformVersion = nextTransformVersion(
            this.GAME[TRANSFORM_VERSION_MANAGER_SYMBOL],
        );
    }
    #transformTree(renderer: Renderer, parentUpdated: boolean) {
        const tvm = this.GAME[TRANSFORM_VERSION_MANAGER_SYMBOL];
        const selfOutOfDate = transformNeedsUpdate(tvm, this.#transformVersion);
        const updateNeeded = parentUpdated || selfOutOfDate;
        renderer.pushTransform();
        if (updateNeeded) {
            const t = renderer.transform;
            Mat23_translateSelfV(t, this.#pos);
            Mat23_rotateSelf(t, this.#angle);
            Mat23_scaleSelfV(t, this.#scale);
            Mat23_skewSelfV(t, this.#skew);
            Mat23_copyFrom(this.#transformMatrix, t);
            if (parentUpdated && !selfOutOfDate) this.#dirtyTransform();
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
    #cleanups: Record<CompID, (() => void)[]> = {};
    #onCurrentCompCleanups: ((gc: () => void) => void)[] = [];
    #addComp(comp: AlreadyBoundComp) {
        const compID = comp.id;
        this.#compStates.set(compID, comp);
        this.#compList = [...this.#compList, comp];
        const gc: (() => any)[] = (this.#cleanups[compID] = []);
        for (const name of allCompKeys(comp)) {
            const property = getPropertyDescriptor(comp, name);
            if (!property) continue;
            if (typeof property.value === "function") {
                // Bind methods to this, not the comp
                // @ts-expect-error
                comp[name] = comp[name].bind(this);
                // this is what turns Comp --> AlreadyBoundComp
            }
            if (property.get) {
                Object.defineProperty(comp, name, {
                    get: property.get.bind(this),
                });
            }
            if (property.set) {
                Object.defineProperty(comp, name, {
                    set: property.set.bind(this),
                });
            }
            if (isCompDescriptor(name)) {
                // do nothing, we already exist
            } else {
                // @ts-expect-error
                if (this[name] !== undefined) {
                    const originalComp = this.#compStates
                        .values()
                        .find((c) => name in c)?.id;
                    this.GAME.fatalError(
                        originalComp
                            ? `while adding comp ${stringify(compID)}: duplicate property ${stringify(name)} originally added by comp ${stringify(originalComp)}`
                            : `illegal property ${stringify(name)} on comp ${stringify(compID)}`,
                    );
                }
                // Assign comp fields to this
                Object.defineProperty(this, name, {
                    // @ts-ignore
                    get: () => comp[name],
                    // @ts-ignore
                    set: (val) => (comp[name] = val),
                    configurable: true,
                    enumerable: property.enumerable,
                });
                gc.push(() => delete this[name as keyof this]);
            }
        }
        this.#onCurrentCompCleanups.push((e: any) => gc.push(e));
        comp.init();
        this.#onCurrentCompCleanups.pop();
        gc.push(comp.cleanup);
        this.emit("use", compID);
    }
    #removeComp(id: CompID) {
        const comp = this.#compStates.get(id);
        this.#compStates.delete(id);
        if (comp) this.#compList = this.#compList.filter((c) => c !== comp);
        this.emit("unuse", id);
        if (this.#cleanups[id]) {
            const cleanups = this.#cleanups[id];
            for (let i = 0; i < cleanups.length; i++) cleanups[i]!();
            delete this.#cleanups[id];
        }
    }
    #checkDependencies(newlyAddedComp: Comp) {
        for (const required of newlyAddedComp.require) {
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
                    `can't remove ${stringify(id)}}: it is required by ${stringify(comp.id)}`,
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
        if (!comp || typeof comp !== "object") {
            this.GAME.fatalError(`invalid comp type "${typeof comp}"`);
        }
        if (comp.id && this.has(comp.id)) {
            this.#removeComp(comp.id);
        }
        this.#checkDependencies(comp);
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
    #tags = new Set<Tag>();
    /**
     * Get the tags of a game object. To update it, use {@link tag()} and
     * {@link untag()}.
     */
    get tags(): ReadonlySet<Tag> {
        return this.#tags;
    }
    /**
     * Add a tag(s) to the game obj.
     *
     * @example
     *     ```js
     *     // add enemy tag
     *     obj.tag("game:enemy");
     *
     *     // add multiple tags
     *     obj.tag(["game:enemy", "game:boss"]);
     *     ```;
     *
     * @param tag - The tag(s) to add.
     */
    tag(tag: Tag | Tag[]) {
        if (isArray(tag)) {
            for (let i = 0; i < tag.length; i++) this.tag(tag[i]!);
            return;
        }
        this.#tags.add(tag);
        this.emit("tag", tag);
    }
    /**
     * Remove a tag(s) from the game obj.
     *
     * @example
     *     ```js
     *     // remove enemy tag
     *     obj.untag("game:enemy");
     *
     *     // remove multiple tags
     *     obj.untag(["game:enemy", "game:boss"]);
     *     ```;
     *
     * @param tag - The tag(s) to remove.
     */
    untag(tag: Tag | Tag[]) {
        if (isArray(tag)) {
            for (let i = 0; i < tag.length; i++) this.untag(tag[i]!);
            return;
        }
        this.#tags.delete(tag);
        this.emit("untag", tag);
    }
    /**
     * If there's certain tag(s) on the game obj.
     *
     * @param tag - The tag(s) for checking.
     * @param all - Whether to return true if the object has all the tags (true,
     *   the default), or if the object has any of the tags (false).
     */
    is(tag: Tag | Tag[], all = true): boolean {
        if (isArray(tag)) {
            return tag[all ? "every" : "some"]((t) => this.is(t));
        }
        return this.#tags.has(tag);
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
        this.GAME.emit(name as any, [this, arg]);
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
        this.#dirtyTransform();
    }
    zIndex = 0;
    #scale = new Vec2(1);
    get scale() {
        return this.#scale;
    }
    set scale(s) {
        Vec2_copy(s, this.#scale);
        this.#dirtyTransform();
    }
    #angle = 0;
    get angle() {
        return this.#angle;
    }
    set angle(a) {
        this.#angle = a;
        this.#dirtyTransform();
    }
    #skew = new Vec2(0);
    get skew() {
        return this.#skew;
    }
    set skew(s) {
        Vec2_copy(s, this.#skew);
        this.#dirtyTransform();
    }
}
