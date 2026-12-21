import {
    BackolonVM,
    Context,
    Importer,
    IndexResolver,
    TaskGen,
    handleError,
} from "@r47onfire/backolon";
import { last } from "lib0/array";
import type Nova from "../index";
import { Screen } from "./Screen";
import { NovaError } from "../errors";

/**
 * A sub-application: a BackolonVM subclass so environment/host hooks are
 * per-app. Apps do not stack alive -- closing unloads immediately; going back
 * re-instantiates from the constructor stack (see Nova.launchApp).
 */
export class App extends BackolonVM {
    readonly screens: Screen[] = [];
    /** Asset unload callbacks, run on close. */
    #unloaders: (() => void)[] = [];
    constructor(readonly GAME: Nova) {
        super(new Importer(new IndexResolver(), []));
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
