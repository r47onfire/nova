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
import { CompCtor } from "../ecs/components/Comp";
import { GameObjRaw } from "../ecs/entity/GameObj";
import { GameObjEvents } from "../ecs/entity/GameObjEvents";
import { GameObj } from "../ecs/entity/GameObjType";
import { System, SystemID } from "../ecs/systems/System";
import type Nova from "../index";
import { InputEvents } from "../input/InputManager";
import { InputID } from "../input/types/bindingTypes";
import { TimeControllerEvents } from "../loop/TimeController";
import { Holder, Registry, RegistryRegistry } from "../registry";
import { Renderer, RendererEvents } from "../rendering/Renderer";

type WithObject<T> = { [K in keyof T]: [T[K], GameObj] };

/** Events belonging to a screen; suspended screens receive none. */
export interface ScreenEvents<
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
    readonly components: Registry<CompCtor>;
    readonly systems: Registry<System>;
    readonly root: GameObjRaw;
    #unloaders: (() => void)[] = [];
    #forceStarted = false;

    constructor(
        readonly GAME: Nova,
        options: ScreenOptions<TButton, TStick, TPointer> = {},
    ) {
        super();
        this.modId = options.modId ?? GAME.gameId;
        this.contexts = options.contexts ?? [];
        this.scripting = options.scripting ?? new ScriptingVM();
        this.rr = options.rr ?? new RegistryRegistry(this.modId);
        this.assets =
            options.assets ??
            new Assets(GAME, GAME.gfx, this as unknown as Screen);
        this.components = this.rr.getBuiltin<CompCtor>("component", {
            synced: true,
        });
        for (const [id, ctor] of objectEntries(DEFAULT_COMPONENTS))
            this.components.register(id, ctor);
        this.systems = this.rr.getBuiltin<System>("system", { synced: true });
        this.systems.on("register", (e) => e.value.init(this as any));
        this.systems.on("remove", (e) => e.value.destroy());
        this.root = new GameObjRaw(GAME as any, null as any, 0, [], []);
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
