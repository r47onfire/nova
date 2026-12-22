import {
    BackolonVM,
    Context,
    handleError,
    Importer,
    IndexResolver,
    RuntimeError,
    TaskGen,
} from "@r47onfire/backolon";
import { EventDispatcher, Vec2, WHITE } from "@r47onfire/game-math";
import { _hascomponents, CompCtor } from "../ecs/components/Comp";
import { GameObjRaw } from "../ecs/entity/GameObj";
import { GameObjEvents } from "../ecs/entity/GameObjEvents";
import { GameObj } from "../ecs/entity/GameObjType";
import { System, SystemID } from "../ecs/systems/System";
import type Nova from "../index";
import { InputEvents, InputSchema } from "../input/InputManager";
import { InputID } from "../input/types/bindingTypes";
import { TimeControllerEvents } from "../loop/TimeController";
import { Holder, Registry, RegistryRegistry } from "../registry";
import { Renderer, RendererEvents } from "../rendering/Renderer";

type WithObject<T> = { [K in keyof T]: [T[K], GameObj] };

/** Events belonging to a screen; suspended screens receive none. */
export interface GlobalEvents<
    TButton extends InputID = InputID,
    TStick extends InputID = InputID,
    TPointer extends InputID = InputID,
>
    extends
        RendererEvents,
        TimeControllerEvents,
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
    constructor() {
        super(new Importer(new IndexResolver(), []));
    }
    override hostInfo() {
        return { runtime: "nova", platform: "browser", arch: "unknown" };
    }
    *printhook(_ctx: Context, items: unknown[]): TaskGen<void> {
        console.log(...items);
    }
    *inputhook(ctx: Context): TaskGen<string> {
        return yield* handleError(ctx, new RuntimeError("nova.api.no_input"));
    }
}

export interface ScreenOptions<
    TButton extends InputID = InputID,
    TStick extends InputID = InputID,
    TPointer extends InputID = InputID,
> {
    /** Namespace this screen registers under, e.g. "aelith", "beepbox". */
    modId?: string;
    /** Input intent schema for this screen; applied while it is current. */
    input?: InputSchema<TButton, TStick, TPointer>;
    /** Share a parent's scripting VM / registries instead of fresh ones. */
    scripting?: ScriptingVM;
    rr?: RegistryRegistry;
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
>
    extends EventDispatcher<GlobalEvents<TButton, TStick, TPointer>>
    implements _hascomponents
{
    readonly modId: string;
    readonly scripting: ScriptingVM;
    readonly rr: RegistryRegistry;
    readonly components: Registry<CompCtor>;
    readonly systems: Registry<System>;
    readonly root: GameObjRaw;
    #unloaders: (() => void)[] = [];
    #pendingAssets = 0;
    #loadedAssets = 0;
    #forceStarted = false;

    constructor(
        readonly GAME: Nova,
        options: ScreenOptions<TButton, TStick, TPointer> = {},
    ) {
        super();
        this.modId = options.modId ?? GAME.gameId;
        this.inputSchema = options.input;
        this.scripting = options.scripting ?? new ScriptingVM();
        this.rr = options.rr ?? new RegistryRegistry(this.modId);
        this.components =
            (this.rr.get(`${this.rr.gameId}:component` as any) as any) ??
            this.rr.createBuiltin<CompCtor>("component", { synced: true });
        this.systems =
            (this.rr.get(`${this.rr.gameId}:system` as any) as any) ??
            this.rr.createBuiltin<System>("system", { synced: true });
        this.systems.on("register", (e) => e.value.init(this as any));
        this.systems.on("remove", (e) => e.value.destroy());
        this.root = new GameObjRaw(GAME as any, null as any, 0, [], []);
    }

    inputSchema?: InputSchema<TButton, TStick, TPointer>;
    /**
     * Set/replace the input schema, e.g. once game data has loaded. Applies
     * immediately if this screen is current.
     */
    setInputSchema(schema: InputSchema<TButton, TStick, TPointer>): void {
        this.inputSchema = schema;
        if (this.GAME.screen === this) this.GAME.input.applySchema(schema);
    }

    system(id: SystemID, implementation: System): Holder<System> {
        this.systems.remove(id);
        return this.systems.register(id, implementation);
    }

    get loading(): boolean {
        return !this.#forceStarted && this.#loadedAssets < this.#pendingAssets;
    }
    get loadProgress(): number {
        return this.#pendingAssets === 0
            ? 1
            : this.#loadedAssets / this.#pendingAssets;
    }
    async trackLoading<T>(promise: Promise<T>): Promise<T> {
        this.#pendingAssets++;
        try {
            return await promise;
        } finally {
            this.#loadedAssets++;
        }
    }
    /** Remove the loading screen and start without every asset loaded. */
    forceStart(): void {
        this.#forceStarted = true;
    }
    drawLoadingScreen(width: number, height: number): void {
        const w = width * 0.8;
        const h = 100;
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
