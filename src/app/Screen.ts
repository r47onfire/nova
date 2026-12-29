import {
    BackolonVM,
    Context,
    handleError,
    Importer,
    IndexResolver,
    objectEntries,
    RuntimeError,
    TaskGen,
} from "@r47onfire/backolon";
import { EventDispatcher, Vec2, WHITE } from "@r47onfire/game-math";
import { Assets } from "../assets/Assets";
import { DEFAULT_COMPONENTS } from "../ecs/components/all";
import { Comp, CompFactory, CompID } from "../ecs/components/Comp";
import { Actor } from "../ecs/entity/Actor";
import { Bone } from "../ecs/entity/Bone";
import { EntityTypeID } from "../ecs/entity/GameObj";
import { GameObjEvents } from "../ecs/entity/GameObjEvents";
import { ActorObj, GameObj } from "../ecs/entity/GameObjType";
import { System, SystemID } from "../ecs/systems/System";
import type Nova from "../index";
import { InputEvents } from "../input/InputManager";
import { InputID } from "../input/types/bindingTypes";
import { Holder, Registry, RegistryRegistry } from "../registry";
import { TagId } from "../registry/Id";
import { EntityTagDef, tagRegistryKey } from "../registry/tags";
import { Renderer, RendererEvents } from "../rendering/Renderer";
import { registerNovaModule } from "../scripting/novaModule";

type WithObject<T> = { [K in keyof T]: [T[K], GameObj] };

/** Events belonging to a screen; suspended screens receive none. */
export interface ScreenEvents<
    TButton extends InputID = InputID,
    TStick extends InputID = InputID,
    TPointer extends InputID = InputID,
>
    extends
        RendererEvents,
        WithObject<GameObjEvents>,
        InputEvents<TButton, TStick, TPointer> {
    loaded: void;
    loaderror: [resourceID: string, failure: any];
    loadprogress: [loaded: number, toLoad: number];
    error: Error;
    beforeupdate: number;
    afterupdate: number;
    beforedraw: Renderer;
    afterdraw: Renderer;
    beforefixedtick: number;
    afterfixedtick: number;
}

/** A screen's scripting VM. */
export class ScriptingVM extends BackolonVM {
    constructor(public game: Nova) {
        super(new Importer(new IndexResolver(), []));
        for (const p of game.loadedPlugins) this.features.add(p);
        registerNovaModule(this);
        this.game.on("loaded_plugin", (p) => this.features.add(p));
    }
    *printhook(_ctx: Context, items: unknown[]): TaskGen<void> {
        console.log(...items);
    }
    *inputhook(ctx: Context): TaskGen<string> {
        return yield* handleError(ctx, new RuntimeError("nova.api.no_input"));
    }
}

export interface ScreenOptions {
    /** Namespace this screen registers under, e.g. "aelith", "beepbox". */
    modId?: string;
    /** Input contexts live while this screen is current. */
    contexts?: string[];
    /** Share a parent's scripting VM / registries instead of fresh ones. */
    scripting?: ScriptingVM;
    rr?: RegistryRegistry;
    assets?: Assets;
}

/**
 * A screen: root object, systems, registries, events, loading state, and
 * optionally its own scripting VM. There is no separate "app" -- pushing a
 * screen is opening a sub-application; a self-contained thing (editor, BeepBox,
 * a demo) is just a screen with its own mod ID and VM, taking its opener in its
 * constructor if it needs special access. Screens stay alive while suspended
 * under others; only close() unloads.
 */
export class Screen<
    TButton extends InputID = InputID,
    TStick extends InputID = InputID,
    TPointer extends InputID = InputID,
> extends EventDispatcher<ScreenEvents<TButton, TStick, TPointer>> {
    readonly modId: string;
    readonly scripting: ScriptingVM;
    readonly rr: RegistryRegistry;
    readonly assets: Assets;
    readonly components: Registry<CompFactory>;
    readonly systems: Registry<System>;
    /**
     * Entity tag definitions, keyed by plain id (`#game:enemy` is stored under
     * `game:enemy`): tag -> entity type ids + included tags. This is the only
     * place tag membership lives; entities carry just a type id.
     */
    readonly entityTags: Registry<EntityTagDef>;
    readonly root: Bone;
    #unloaders: (() => void)[] = [];
    #forceStarted = false;

    constructor(
        readonly GAME: Nova,
        options: ScreenOptions = {},
    ) {
        super();
        this.modId = options.modId ?? GAME.gameId;
        this.contexts = options.contexts ?? [];
        this.scripting = options.scripting ?? new ScriptingVM(GAME);
        this.rr = options.rr ?? new RegistryRegistry(this.modId);
        this.assets = options.assets ?? new Assets(GAME, this);
        this.components = this.rr.getBuiltin<CompFactory>("component", {
            synced: true,
        });
        for (const [id, ctor] of objectEntries(DEFAULT_COMPONENTS))
            if (!this.components.getList().some((e) => e.id === id))
                this.components.register(id, ctor);
        this.systems = this.rr.getBuiltin<System>("system", { synced: true });
        this.systems.on("register", (e) => e.value.init(this));
        this.systems.on("remove", (e) => e.value.destroy());
        this.entityTags = this.rr.getBuiltin<EntityTagDef>("entity_tag", {
            synced: true,
        });
        this.root = new Bone(GAME as any, null as any, 0, [], "nova:root");
        this.root.screen = this as Screen<any, any, any>;
        // Plugins install their per-screen state here, in one place, before
        // preregister()/created_screen -- a new screen gets physics etc.
        // with no manual plug and no created_screen subscription per plugin.
        const plugins = GAME.plugins ?? [];
        for (let i = 0; i < plugins.length; i++)
            plugins[i]!.loadScreen?.(this as Screen<any, any, any>);
        this.preregister();
        GAME.emit("created_screen", this);
    }

    /**
     * Hook called to initialize stuff that _must_ be initialized prior to the
     * `created_screen` event being fired on the top-level {@link Nova} (which
     * plugins may use to install custom components, for example).
     */
    preregister() {}

    readonly contexts: string[];

    /**
     * Define (or redefine) an entity tag: the type ids in it, plus other tags
     * it includes transitively. Redefining takes effect immediately for every
     * existing entity, since membership is resolved from this registry on each
     * is()/get() call.
     */
    defineTag(
        tag: TagId,
        types: EntityTypeID[] = [],
        includes: TagId[] = [],
    ): void {
        const key = tagRegistryKey(tag);
        this.entityTags.remove(key);
        this.entityTags.register(key, { types, includes });
    }
    /**
     * Spawn an entity under root with the given type id (default
     * "nova:entity"). Rolls back entirely if a comp's init throws.
     */
    spawn<T extends Comp[]>(
        comps: [...T] = [] as unknown as [...T],
        entityType: EntityTypeID = "nova:entity",
    ): GameObj<T[number]> {
        return this.root.add(comps, entityType);
    }
    /**
     * Spawn an Actor (model/animation entity) directly under root -- the only
     * place Actors may live. Model is a declarative object or a builder
     * function; from Backolon, nova:game actor(fn) passes a script.
     */
    actor<T extends Comp[]>(
        comps: [...T] = [] as unknown as [...T],
        entityType: EntityTypeID = "nova:actor",
        model?: unknown,
    ): ActorObj<T[number]> {
        const obj = new Actor(
            this.GAME as any,
            this.root as unknown as GameObj,
            // id counter lives on GameObjRaw; root.add would make a Bone
            Bone.nextId(),
            comps,
            entityType,
            model,
        );
        obj.screen = this as Screen<any, any, any>;
        return obj as ActorObj<T[number]>;
    }
    /** All entities matching a type id or `#tag`, recursively. */
    get(tagOrType: TagId | EntityTypeID): GameObj[] {
        return this.root.get(tagOrType, true);
    }
    /** All entities with a component, recursively. */
    getByComp(id: CompID): GameObj[] {
        return this.root.getByComp(id, true);
    }
    system(id: SystemID, implementation: System): Holder<System> {
        this.systems.remove(id);
        return this.systems.register(id, implementation);
    }

    get loading(): boolean {
        return !this.#forceStarted && this.assets.progress < 1;
    }
    get loadProgress(): number {
        return this.assets.progress;
    }
    /** Remove the loading screen and start without every asset loaded. */
    forceStart(): void {
        this.#forceStarted = true;
    }
    drawLoadingScreen(width: number, height: number): void {
        const w = width * 0.8;
        const h = 30;
        const x = width / 2 - w / 2;
        const y = height / 2 - h / 2;

        // outline
        this.GAME.gfx.drawRect({
            pos: new Vec2(x, y),
            width: w,
            height: h,
            outline: { width: 2, color: WHITE },
        });
        // body
        this.GAME.gfx.drawRect({
            pos: new Vec2(x, y),
            width: w * this.loadProgress,
            height: h,
            color: WHITE,
        });
    }

    trackAsset<T>(asset: T, unload: (asset: T) => void): T {
        this.#unloaders.push(() => unload(asset));
        return asset;
    }

    onEnter?(): void;
    onExit?(): void;

    /**
     * Unload everything this screen owns. Idempotent-ish; root screen is never
     * closed by the stack.
     */
    close(): void {
        this.onExit?.();
        this.root.destroy();
        for (const id of [...this.systems.keys()]) this.systems.remove(id);
        for (let i = this.#unloaders.length - 1; i >= 0; i--)
            this.#unloaders[i]!();
        this.#unloaders.length = 0;
        this.scripting.modules = {};
    }
}
