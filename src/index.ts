import { COLOR_BLUE, EventDispatcher } from "@r47onfire/game-math";
import { last } from "lib0/array";
import { Screen, ScreenEvents } from "./app/Screen";
import { Decoder, DecoderName, DecoderTarget } from "./assets/Assets";
import { ConfigOption } from "./config/ConfigOption";
import { ModRecord } from "./config/ModRecord";
import {
    GameObjVersionManager,
    TRANSFORM_VERSION_MANAGER_SYMBOL,
} from "./ecs/entity/VersionManager";
import { System, type SystemID } from "./ecs/systems/System";
import { InputManager, InputManagerOptions } from "./input/InputManager";
import { InputID } from "./input/types/bindingTypes";
import {
    TimeController,
    TimeControllerEvents,
    TimeControllerOptions,
} from "./loop/TimeController";
import { NovaPlugin } from "./Plugin";
import { Holder, Registry, RegistryRegistry } from "./registry";
import { Renderer, RendererOptions } from "./rendering/Renderer";
export * from "@r47onfire/game-math";
export * from "./app";
export * from "./assets/Assets";
export * from "./config/ConfigOption";
export * from "./config/ModRecord";
export * from "./ecs/components/BodyComp";
export * from "./ecs/components/script";
export * from "./ecs/components/SpriteComp";
export * from "./ecs/entity/Actor";
export * from "./ecs/entity/Bone";
export * from "./ecs/entity/GameObj";
export * from "./ecs/entity/GameObjType";
export * from "./ecs/systems/physicsPlugin";
export * from "./ecs/systems/PhysicsSystem";
export * from "./Plugin";
export * from "./rendering/debugText";
export * from "./scripting/novaModule";

export interface NovaOptions
    extends RendererOptions, InputManagerOptions, TimeControllerOptions {
    /**
     * Namespace for this game's built-in registries (the registry of registries
     * is `${gameId}:root`, the component registry is `${gameId}:component`,
     * ...). Defaults to "nova".
     */
    gameId?: string;
    /** Plugins providing physics, font formats, components, etc. */
    plugins?: NovaPlugin[];
}

export interface GlobalEvents extends TimeControllerEvents {
    error: any;
    created_screen: Screen<any, any, any>;
    loaded_plugin: string;
    /** Runs with the index of the gamepad that was connected */
    gamepadconnected: number;
    /** Runs with the index of the gamepad that was disconnected */
    gamepaddisconnected: number;
}

export default class Nova extends EventDispatcher<GlobalEvents> {
    readonly gfx: Renderer;
    readonly gameId: string;
    #timeController: TimeController;
    input: InputManager<InputID, InputID, InputID>;
    [TRANSFORM_VERSION_MANAGER_SYMBOL] = new GameObjVersionManager();
    /** Nova-level registries (sprites, fonts, input bindings). */
    readonly rr: RegistryRegistry;
    /** All config options (including input actions), by id path. */
    readonly config: Registry<ConfigOption<any>>;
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
    get systems() {
        return this.screen.systems;
    }
    get root() {
        return this.screen.root;
    }
    emitScreen<N extends keyof ScreenEvents>(
        name: N & (ScreenEvents[N] extends void ? N : never),
    ): void;
    emitScreen<N extends keyof ScreenEvents>(
        name: N,
        arg: ScreenEvents[N],
    ): void;
    emitScreen(name: string, arg?: any) {
        return this.screen.emit(name as any, arg);
    }
    constructor(options: NovaOptions) {
        super();
        this.gameId = options.gameId ?? "nova";
        this.rr = new RegistryRegistry(this.gameId);
        this.config = this.rr.createBuiltin("config");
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
        this.#screens.push(new Screen(this)); // dummy root screen
        // register plugins after the dummy root so that nothing sees its creation event
        for (const plugin of options.plugins ?? []) {
            this.plug(plugin);
        }
        // Black screen until start(screen) is called.
        this.gfx.doFrame(() => {});
    }
    loadedPlugins = new Set<string>();
    /**
     * Every plugged plugin, in plug order. Screen's constructor runs each
     * plugin's loadScreen hook, so per-screen state (physics system, ...) is
     * installed by the screen itself rather than by every plugin subscribing to
     * created_screen and replaying existing screens.
     */
    readonly plugins: NovaPlugin[] = [];
    /**
     * Asset decoders scoped under their target registry:
     * decoders["nova:sprite"]["img"]. Provided by core and by plugins.
     */
    readonly decoders: Record<string, Record<string, Decoder<any, any>>> = {};
    registerDecoder<T extends DecoderTarget, D extends DecoderName<T>>(
        target: T,
        name: D,
        decoder: Decoder<T, D>,
    ) {
        if (this.decoders[target]?.[name as string]) return;
        (this.decoders[target] ??= {})[name as string] = decoder;
    }
    plug(plugin: NovaPlugin) {
        if (this.loadedPlugins.has(plugin.id)) return;
        this.loadedPlugins.add(plugin.id);
        this.plugins.push(plugin);
        try {
            plugin.load(this);
            // Screens created from now on install this in their constructor;
            // screens that already exist (including the dummy root) get it
            // here, so plugging late works the same as plugging early.
            const screens = this.screens;
            for (let i = 0; i < screens.length; i++)
                plugin.loadScreen?.(screens[i]!);
        } catch (e) {
            // A plugin that failed to load is not loaded: unrecord it so it
            // can be plugged again. Screens it already installed on keep
            // that state; loadScreen must be idempotent per screen.
            this.loadedPlugins.delete(plugin.id);
            const i = this.plugins.indexOf(plugin);
            if (i >= 0) this.plugins.splice(i, 1);
            throw e;
        }
        this.emit("loaded_plugin", plugin.id);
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
            this.screen.emit("beforeupdate", dt);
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
            this.emitScreen("afterupdate", dt);
            // Draw
            r.doFrame(() => {
                this.emitScreen("beforedraw", r);
                for (
                    let i = 0, list = this.screen.systems.getList();
                    i < list.length;
                    i++
                )
                    list[i]!.value.beforeDraw(r);
                this.screen.root.drawTree(r);
                for (
                    let i = 0, list = this.screen.systems.getList();
                    i < list.length;
                    i++
                )
                    list[i]!.value.afterDraw(r);
                this.emitScreen("afterdraw", r);
            });
        } catch (e) {
            this.fatalError(e);
        }
    }
    #fixedTick(dt: number) {
        if (this.screen.loading) return;
        try {
            this.emitScreen("beforefixedtick", dt);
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
            this.emitScreen("afterfixedtick", dt);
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
