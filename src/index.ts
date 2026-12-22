import {
    Color,
    COLOR_BLUE,
    EventDispatcher,
    Vec2
} from "@r47onfire/game-math";
import { last } from "lib0/array";
import { App } from "./app/App";
import type { _hascomponents } from "./ecs/components/Comp";
import { GameObjEvents } from "./ecs/entity/GameObjEvents";
import { GameObj } from "./ecs/entity/GameObjType";
import {
    GameObjVersionManager,
    TRANSFORM_VERSION_MANAGER_SYMBOL,
} from "./ecs/entity/VersionManager";
import { System, type SystemID } from "./ecs/systems/System";
import {
    InputEvents,
    InputManager,
    InputManagerOptions,
} from "./input/InputManager";
import { InputID } from "./input/types/bindingTypes";
import {
    TimeController,
    TimeControllerEvents,
    TimeControllerOptions,
} from "./loop/TimeController";
import { Holder } from "./registry";
import {
    Renderer,
    RendererEvents,
    RendererOptions,
} from "./rendering/Renderer";
export * from "@r47onfire/game-math";
export * from "./app";

export interface NovaOptions<
    TButton extends InputID,
    TStick extends InputID,
    TPointer extends InputID,
>
    extends
        RendererOptions,
        InputManagerOptions<TButton, TStick, TPointer>,
        TimeControllerOptions {
    /**
     * Namespace for this game's built-in registries (the registry of registries
     * is `${gameId}:root`, the component registry is `${gameId}:component`,
     * ...). Defaults to "nova".
     */
    gameId?: string;
}

export interface GlobalEvents<
    TButton extends InputID,
    TStick extends InputID,
    TPointer extends InputID,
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
    sceneLeave: string;
    sceneEnter: string;
    beforeupdate: number;
    afterupdate: number;
    beforedraw: Renderer;
    afterdraw: Renderer;
    beforefixedtick: number;
    afterfixedtick: number;
}

type WithObject<T> = { [K in keyof T]: [T[K], GameObj] };

export default class Nova<
    TButton extends InputID = InputID,
    TStick extends InputID = InputID,
    TPointer extends InputID = InputID,
>
    extends EventDispatcher<GlobalEvents<TButton, TStick, TPointer>>
    implements _hascomponents
{
    readonly gfx: Renderer;
    readonly gameId: string;
    #timeController: TimeController;
    input: InputManager<TButton, TStick, TPointer>;
    [TRANSFORM_VERSION_MANAGER_SYMBOL] = new GameObjVersionManager();
    /**
     * App stack. Switching apps does not unload the previous one; only
     * closeAndGoBack()/quit() unload. Nova itself only handles rendering,
     * input, and texture loading -- systems/registries live on the App.
     */
    /** App stack; apps[0] is the dummy root app, never popped. */
    readonly #apps: App[] = [];
    get apps(): readonly App[] {
        return this.#apps;
    }
    get currentApp(): App {
        return last(this.#apps);
    }
    get rr() {
        return this.currentApp.rr;
    }
    get components() {
        return this.currentApp.components;
    }
    get systems() {
        return this.currentApp.systems;
    }
    get root() {
        return this.currentApp.root;
    }
    /** Events go only to the current app; suspended apps receive nothing. */
    override emit(name: any, arg?: any): void {
        this.currentApp?.emit(name, arg);
    }
    constructor(options: NovaOptions<TButton, TStick, TPointer>) {
        super();
        this.gameId = options.gameId ?? "nova";
        this.input = new InputManager(
            this,
            options,
            (this.gfx = new Renderer(this, options)),
        );
        this.#timeController = new TimeController(this, options);
        this.#apps.push(new App(this as any)); // dummy root app
        // Black screen until start(app) is called.
        this.gfx.doFrame(() => {});
    }
    /** Start running with the given app. */
    start(app: App): App {
        this.start = undefined as any;
        this.pushApp(app);
        this.input.update(0, this.gfx.width, this.gfx.height); // drain
        this.#timeController.start(
            (dt) => this.#fixedTick(dt),
            (dt) => this.#frameMain(dt),
        );
        return app;
    }
    /** Switch to another app; the previous one stays alive on the stack. */
    pushApp(app: App): App {
        if (this.#apps.includes(app))
            throw new Error("App is already on the stack");
        this.#apps.push(app);
        return app;
    }
    /**
     * Close (unload) the current app and resume the previous, still alive. The
     * dummy root app can never be popped.
     */
    closeAndGoBack(): App {
        if (this.#apps.length <= 1) return this.currentApp;
        this.#apps.pop()!.close();
        return this.currentApp;
    }
    quit() {
        while (this.#apps.length > 1) this.#apps.pop()!.close();
        this.#timeController.stop();
        this.input.stop();
        this.gfx.destroy();
    }
    fatalError(err: any): never {
        this.#timeController.stop();
        this.gfx.backgroundColor = COLOR_BLUE;
        // TODO: draw bluescreen
        const error = err instanceof Error ? err : new Error(String(err));
        this.emit("error", error);
        throw error;
    }
    #frameMain(dt: number) {
        const r = this.gfx;
        if (this.currentApp.loading) {
            this.input.update(dt, r.width, r.height);
            r.doFrame(() => this.currentApp.drawLoadingScreen());
            return;
        }
        try {
            this.input.update(dt, r.width, r.height);
            // Update root object
            this.emit("beforeupdate", dt);
            for (
                let i = 0, list = this.currentApp.systems.getList();
                i < list.length;
                i++
            )
                list[i]!.value.beforeUpdate(dt);
            this.currentApp.root.update(dt);
            for (
                let i = 0, list = this.currentApp.systems.getList();
                i < list.length;
                i++
            )
                list[i]!.value.afterUpdate(dt);
            this.emit("afterupdate", dt);
            // Draw
            r.doFrame(() => {
                this.emit("beforedraw", r);
                for (
                    let i = 0, list = this.currentApp.systems.getList();
                    i < list.length;
                    i++
                )
                    list[i]!.value.beforeDraw(r);
                // TODO: transform root, draw root
                r.drawRect({
                    pos: new Vec2(100, 100),
                    width: 100,
                    height: 100,
                    color: new Color(255, 0, 0),
                });
                r.drawCircle({
                    pos: new Vec2(350, 150),
                    radius: 50,
                    color: new Color(0, 255, 0),
                });
                for (
                    let i = 0, list = this.currentApp.systems.getList();
                    i < list.length;
                    i++
                )
                    list[i]!.value.afterDraw(r);
                this.emit("afterdraw", r);
            });
        } catch (e) {
            this.fatalError(e);
        }
    }
    #fixedTick(dt: number) {
        if (this.currentApp.loading) return;
        try {
            this.emit("beforefixedtick", dt);
            for (
                let i = 0, list = this.currentApp.systems.getList();
                i < list.length;
                i++
            )
                list[i]!.value.beforeFixedTick(dt);
            this.currentApp.root.fixedTick(dt);
            for (
                let i = 0, list = this.currentApp.systems.getList();
                i < list.length;
                i++
            )
                list[i]!.value.afterFixedTick(dt);
            this.emit("afterfixedtick", dt);
        } catch (e) {
            this.fatalError(e);
        }
    }
    /**
     * Register a system under an id, replacing (and destroying) any system
     * already registered under that id. A replacement runs last in hook order,
     * where the new registration lands.
     */
    system(id: SystemID, implementation: System): Holder<System> {
        return this.currentApp.system(id, implementation);
    }
}
