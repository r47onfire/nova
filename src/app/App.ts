import {
    BackolonVM,
    Context,
    Importer,
    IndexResolver,
    TaskGen,
    handleError,
} from "@r47onfire/backolon";
import { last } from "lib0/array";
import { EventDispatcher } from "@r47onfire/game-math";
import type Nova from "../index";
import { Screen } from "./Screen";
import { CompCtor } from "../ecs/components/Comp";
import { GameObjRaw } from "../ecs/entity/GameObj";
import { System, SystemID } from "../ecs/systems/System";
import { Holder, Registry } from "../registry";
import { RegistryRegistry } from "../registry/RegistryRegistry";
import { NovaError } from "../errors";

/**
 * A sub-application: a BackolonVM subclass so environment/host hooks are
 * per-app. System stuff (registries, systems, physics) lives here; the Nova
 * instance only handles rendering, input, and texture loading. Switching apps
 * does not unload the previous one -- it stays alive on the stack; only an
 * explicit close() unloads.
 */
export class App extends BackolonVM {
    /** Screen stack; screens[0] is the dummy root screen, never popped. */
    readonly screens: Screen[] = [];
    #pendingAssets = 0;
    #loadedAssets = 0;
    #forceStarted = false;
    /** True while assets are loading and start has not been forced. */
    get loading(): boolean {
        return !this.#forceStarted && this.#loadedAssets < this.#pendingAssets;
    }
    get loadProgress(): number {
        return this.#pendingAssets === 0
            ? 1
            : this.#loadedAssets / this.#pendingAssets;
    }
    /** Track an asset load; the app shows its loading screen until done. */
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
    /** Drawn while loading; override for a custom loading screen. */
    drawLoadingScreen(): void {
        const r = this.GAME.gfx;
        r.drawRect({
            pos: { x: 100, y: 100 } as any,
            width: 200 * this.loadProgress,
            height: 16,
            color: undefined as any,
        });
    }
    /** Asset unload callbacks, run on close. */
    #unloaders: (() => void)[] = [];
    /** All registries belonging to this app. */
    readonly rr: RegistryRegistry;
    readonly components: Registry<CompCtor>;
    readonly systems: Registry<System>;
    readonly root: GameObjRaw;
    constructor(readonly GAME: Nova) {
        super(new Importer(new IndexResolver(), []));
        this.rr = new RegistryRegistry(GAME.gameId);
        this.components = this.rr.createBuiltin<CompCtor>("component", {
            synced: true,
        });
        this.systems = this.rr.createBuiltin<System>("system", {
            synced: true,
        });
        this.systems.on("register", (e) => e.value.init(this as any));
        this.systems.on("remove", (e) => e.value.destroy());
        this.root = new GameObjRaw(GAME as any, null as any, 0, [], []);
        this.screens.push(new Screen(this)); // dummy root screen
    }

    system(id: SystemID, implementation: System): Holder<System> {
        this.systems.remove(id);
        return this.systems.register(id, implementation);
    }

    get screen(): Screen | undefined {
        return last(this.screens);
    }

    pushScreen(screen: Screen): Screen {
        this.screen?.onExit?.();
        this.screens.push(screen);
        screen.onEnter?.();
        return screen;
    }

    popScreen(destroy = true): Screen | undefined {
        if (this.screens.length <= 1) return undefined; // root screen stays
        const screen = this.screens.pop();
        screen?.onExit?.();
        if (destroy) screen?.destroy();
        this.screen?.onEnter?.();
        return screen;
    }

    /** Register an asset unload callback; returns the asset. */
    trackAsset<T>(asset: T, unload: (asset: T) => void): T {
        this.#unloaders.push(() => unload(asset));
        return asset;
    }

    /** Unload everything this app owns. Idempotent. */
    close(): void {
        while (this.screens.length > 0) {
            const screen = this.screens.pop()!;
            screen.onExit?.();
            screen.destroy();
        }
        this.root.destroy();
        for (const id of [...this.systems.keys()]) this.systems.remove(id);
        for (let i = this.#unloaders.length - 1; i >= 0; i--) {
            this.#unloaders[i]!();
        }
        this.#unloaders.length = 0;
        this.modules = {};
        // cause an error on reuse
        Reflect.setPrototypeOf(
            this,
            new Proxy(
                {},
                {
                    get() {
                        throw new Error("App is closed");
                    },
                },
            ),
        );
    }

    override hostInfo() {
        return { runtime: "nova", platform: "browser", arch: "unknown" };
    }

    *printhook(
        _ctx: Context,
        items: unknown[],
        _stream?: unknown,
    ): TaskGen<void> {
        console.log(...items);
    }

    *inputhook(ctx: Context): TaskGen<string> {
        return yield* handleError(ctx, new NovaError("nova.api.no_input"));
    }
}

export type AppConstructor = new (nova: Nova) => App;
