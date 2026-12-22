import { Color, COLOR_BLUE, Vec2 } from "@r47onfire/game-math";
import { last } from "lib0/array";
import { Screen } from "./app/Screen";
import { ConfigOption } from "./config/ConfigOption";
import { ModRecord } from "./config/ModRecord";
import { Assets } from "./assets/Assets";
import {
    GameObjVersionManager,
    TRANSFORM_VERSION_MANAGER_SYMBOL,
} from "./ecs/entity/VersionManager";
import { System, type SystemID } from "./ecs/systems/System";
import { InputManager, InputManagerOptions } from "./input/InputManager";
import { InputID } from "./input/types/bindingTypes";
import { TimeController, TimeControllerOptions } from "./loop/TimeController";
import { Holder, Registry, RegistryRegistry } from "./registry";
import { Renderer, RendererOptions } from "./rendering/Renderer";
export * from "@r47onfire/game-math";
export * from "./app";
export * from "./config/ConfigOption";
export * from "./config/ModRecord";
export * from "./assets/Assets";

export interface NovaOptions
    extends RendererOptions, InputManagerOptions, TimeControllerOptions {
    /**
     * Namespace for this game's built-in registries (the registry of registries
     * is `${gameId}:root`, the component registry is `${gameId}:component`,
     * ...). Defaults to "nova".
     */
    gameId?: string;
}

export default class Nova {
    readonly gfx: Renderer;
    readonly gameId: string;
    #timeController: TimeController;
    input: InputManager<InputID, InputID, InputID>;
    [TRANSFORM_VERSION_MANAGER_SYMBOL] = new GameObjVersionManager();
    /** Nova-level registries (sprites, fonts, input bindings). */
    readonly rr: RegistryRegistry;
    /** All config options (including input actions), by id path. */
    readonly config: Registry<ConfigOption<any>>;
    readonly assets: Assets;
    /** Persistent config values, separate from config option definitions. */
    readonly configValues: Registry<unknown>;
    /** Persistent index of installed mods: id -> where to download from. */
    readonly mods: Registry<ModRecord>;
    /**
     * Screen stack; screens[0] is the dummy root screen, never popped. Pushing
     * a screen is opening a sub-application; suspended screens stay alive. Nova
     * is little more than this stack plus the renderer/input; everything else
     * is handled by Screen and any subclasses.
     */
    readonly #screens: Screen[] = [];
    #resolvers: ((value: any) => void)[] = [];
    get screens(): readonly Screen[] {
        return this.#screens;
    }
    get screen(): Screen {
        return last(this.#screens);
    }
    get components() {
        return this.screen.components;
    }
    get systems() {
        return this.screen.systems;
    }
    get root() {
        return this.screen.root;
    }
    /** Events go only to the current screen; suspended screens get none. */
    emit(name: any, arg?: any): void {
        this.screen?.emit(name, arg);
    }
    constructor(options: NovaOptions) {
        this.gameId = options.gameId ?? "nova";
        this.rr = new RegistryRegistry(this.gameId);
        this.config = this.rr.createBuiltin("config");
        this.assets = new Assets(this);
        this.configValues = this.rr.createBuiltin("config/values", {
            persistent: true,
        });
        this.mods = this.rr.createBuiltin<ModRecord>("mods", {
            persistent: true,
        });
        this.input = new InputManager(
            this,
            options,
            (this.gfx = new Renderer(this, options)),
        );
        this.#timeController = new TimeController(this, options);
        this.#screens.push(new Screen(this as any)); // dummy root screen
        // Black screen until start(screen) is called.
        this.gfx.doFrame(() => {});
    }
    /** Start running with the given screen. */
    start(screen: Screen): Screen {
        this.start = undefined as any;
        this.pushScreen(screen);
        this.input.update(0, this.gfx.width, this.gfx.height); // drain
        this.#timeController.start(
            (dt) => this.#fixedTick(dt),
            (dt) => this.#frameMain(dt),
        );
        return screen;
    }
    /**
     * Push a screen (open a sub-application). Resolves with the value the
     * screen returns when it is popped.
     */
    pushScreen<T = void>(screen: Screen): Promise<T> {
        if (this.#screens.includes(screen))
            throw new Error("Screen is already on the stack");
        this.input.liveContexts = new Set(screen.contexts);
        this.screen.onExit?.();
        this.#screens.push(screen);
        const { promise, resolve } = Promise.withResolvers<T>();
        this.#resolvers.push(resolve);
        screen.onEnter?.();
        return promise;
    }
    /**
     * Close (unload) the current screen, resume the previous (still alive), and
     * resolve its pushScreen promise with `value`. The dummy root screen can
     * never be popped.
     */
    popScreen(value?: any): Screen {
        if (this.#screens.length <= 1) return this.screen;
        const popped = this.#screens.pop()!;
        const resolve = this.#resolvers.pop();
        try {
            popped.close();
        } finally {
            resolve?.(value);
            this.input.liveContexts = new Set(this.screen.contexts);
            this.screen.onEnter?.();
        }
        return this.screen;
    }
    quit() {
        while (this.#screens.length > 1) this.popScreen();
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
        if (this.screen.loading) {
            this.input.update(dt, r.width, r.height);
            r.doFrame(() => this.screen.drawLoadingScreen(r.width, r.height));
            return;
        }
        try {
            this.input.update(dt, r.width, r.height);
            // Update root object
            this.emit("beforeupdate", dt);
            for (
                let i = 0, list = this.screen.systems.getList();
                i < list.length;
                i++
            )
                list[i]!.value.beforeUpdate(dt);
            this.screen.root.update(dt);
            for (
                let i = 0, list = this.screen.systems.getList();
                i < list.length;
                i++
            )
                list[i]!.value.afterUpdate(dt);
            this.emit("afterupdate", dt);
            // Draw
            r.doFrame(() => {
                this.emit("beforedraw", r);
                for (
                    let i = 0, list = this.screen.systems.getList();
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
                    let i = 0, list = this.screen.systems.getList();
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
        if (this.screen.loading) return;
        try {
            this.emit("beforefixedtick", dt);
            for (
                let i = 0, list = this.screen.systems.getList();
                i < list.length;
                i++
            )
                list[i]!.value.beforeFixedTick(dt);
            this.screen.root.fixedTick(dt);
            for (
                let i = 0, list = this.screen.systems.getList();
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
        return this.screen.system(id, implementation);
    }
}
