import { objectEntries } from "@r47onfire/backolon";
import { Quad } from "@r47onfire/game-math";
import type { Screen } from "../app/Screen";
import type Nova from "../index";
import { Holder, Registry } from "../registry";
import type { Id } from "../registry/Id";
import { PackSpriteOpt, Renderer } from "../rendering/Renderer";
import { SpriteID } from "../rendering/Sprite";
import { TexFilter } from "../rendering/Texture";

export type AssetID = Id<"nova:asset">;

/**
 * Decoders by name: what data each takes and what value it produces.
 * `load(id, decoder, data)` is typed off this interface; plugins add
 * decoders (e.g. "gif") by declaration merging here and registering the
 * implementation with `game.registerDecoder`.
 */
export interface AssetDecoders {
    "nova:sprite": {
        img: {
            data: string | URL | ({ src: string | URL } & PackSpriteOpt);
            value: SpriteID;
        };
        sheet: {
            data: { src: string | URL } & PackSpriteOpt;
            value: SpriteID;
        };
        imgs: {
            data: { srcs: (string | URL)[]; filter?: TexFilter };
            value: SpriteID;
        };
        // aseprite: {
        //     data: {
        //         image: string | URL;
        //         json: string | URL;
        //         filter?: TexFilter;
        //     };
        //     value: SpriteID;
        // };
    };
    "nova:text": {
        url: { data: string | URL; value: string };
    }
}

/**
 * A decoder turns data into a value, registering whatever it produces
 * (packed sprites, frames) in the target registry along the way. The
 * Asset itself is registered by `load` before decoding starts.
 */
export type Decoder<D extends DecoderName = DecoderName> = (
    game: Nova,
    assets: Assets,
    id: AssetID,
    data: AssetDecoders[D]["data"],
) => Promise<AssetDecoders[D]["value"]>;

/** One asset, Kaplay-style: registered immediately, fills in on load. */
export class Asset<V = any> {
    value?: V;
    loaded = false;
    error?: unknown;
    readonly promise: Promise<V>;

    constructor(
        readonly id: AssetID,
        readonly decoder: string,
        load: () => Promise<V>,
        onLoaded: () => void,
        onError: (error: unknown) => void,
    ) {
        // Deferred a microtask so `load` can register the Asset before
        // the decoder runs and looks for it.
        this.promise = Promise.resolve().then(load).then(
            (value) => {
                this.value = value;
                this.loaded = true;
                onLoaded();
                return value;
            },
            (error) => {
                this.error = error;
                onError(error);
                throw error;
            },
        );
    }
}

const builtinDecoders: { [D in DecoderName]: Decoder<D> } = {
    sprite: async (game, assets, id, data) => {
        const { src, ...opt } =
            typeof data === "string" || data instanceof URL
                ? { src: data }
                : data;
        const bitmap = await fetch(src);
        game.gfx.packSprite(id as SpriteID, bitmap, opt);
        return id as SpriteID;
    },
    spritesheet: async (game, assets, id, data) => {
        const { src, ...opt } = data;
        const bitmap = await ctx.fetchBitmap(src);
        game.gfx.packSprite(id as SpriteID, bitmap, opt);
        return id as SpriteID;
    },
    "sprite-sequence": async (game, assets, id, data) => {
        for (let i = 0; i < data.srcs.length; i++) {
            const bitmap = await ctx.fetchBitmap(data.srcs[i]!);
            ctx.gfx.packSprite(`${id}/${i}` as SpriteID, bitmap, {
                filter: data.filter,
            });
            if (i === 0)
                ctx.gfx.packSprite(id as SpriteID, bitmap, {
                    filter: data.filter,
                });
        }
        return id as SpriteID;
    },
    // aseprite: async (game, assets, id, data) => {
    //     const [bitmap, json] = await Promise.all([
    //         ctx.fetchBitmap(data.image),
    //         ctx.fetchJSON(data.json),
    //     ]);
    //     // Aseprite JSON: frames is a map (or array) of frame rects in
    //     // sheet pixels. Frame order is the map's insertion order.
    //     const raw = Array.isArray(json.frames)
    //         ? json.frames
    //         : Object.values(json.frames);
    //     const frames = raw.map(
    //         (f: any) =>
    //             new Quad(
    //                 f.frame.x / bitmap.width,
    //                 f.frame.y / bitmap.height,
    //                 f.frame.w / bitmap.width,
    //                 f.frame.h / bitmap.height,
    //             ),
    //     );
    //     ctx.gfx.packFrames(id as SpriteID, bitmap, frames, data.filter);
    //     return id as SpriteID;
    // },
    text: async (game, assets, id, data) => (await fetch(data)).text(),
};

/**
 * Unified asset loading: `load(id, decoder, data)`. Decoders live on the
 * Nova instance (`game.decoders`), provided by core and by plugins via
 * plug(); each screen has its own asset registry (shared with sub-screens
 * through ScreenOptions) for progress and holder binding.
 */
export class Assets {
    readonly registry: Registry<Asset>;
    #root = new URL(document.baseURI);
    #game: Nova;
    #renderer: Renderer;
    #screen: Screen;

    constructor(game: Nova, renderer: Renderer, screen: Screen) {
        this.#game = game;
        this.#renderer = renderer;
        this.#screen = screen;
        this.registry = screen.rr.getBuiltin<Asset>("asset", {
            synced: true,
        });
        for (const [name, value] of objectEntries(builtinDecoders))
            if (!game.decoders.has(name))
                game.registerDecoder(name, value);
    }

    /** Base URL relative srcs resolve against (Kaplay's loadRoot). */
    set root(root: string | URL) {
        this.#root = new URL(root, document.baseURI);
    }

    #context(): DecoderContext {
        const fetchChecked = async (src: string | URL) => {
            const url = new URL(src, this.#root);
            const response = await fetch(url);
            if (!response.ok)
                throw new Error(`load ${url}: ${response.status}`);
            return response;
        };
        return {
            game: this.#game,
            gfx: this.#renderer,
            screen: this.#screen,
            fetch: fetchChecked,
            fetchBitmap: async (src) =>
                createImageBitmap(await (await fetchChecked(src)).blob()),
            fetchJSON: async (src) => (await fetchChecked(src)).json(),
        };
    }

    /**
     * Load an asset: registers the Asset immediately (holders bind,
     * progress counts it), then runs the named decoder on `data`.
     * Loading an id that is already registered returns the existing
     * Asset instead of decoding twice.
     */
    load<D extends DecoderName>(
        id: AssetID,
        decoder: D,
        data: AssetDecoders[D]["data"],
    ): Promise<Asset<AssetDecoders[D]["value"]>> {
        const existing = this.registry.get(id);
        if (existing) return existing.promise.then(() => existing);
        const decode = this.#game.decoders.get(decoder);
        if (!decode)
            throw new Error(
                `no decoder "${decoder}" (is the plugin that provides it plugged in?)`,
            );
        const asset = new Asset(
            id,
            decoder,
            () => decode(this.#context(), id, data),
            () => this.#screen.emit("loaded"),
            (error) => this.#screen.emit("loaderror", [id, error]),
        );
        this.registry.register(id, asset);
        return asset.promise.then(() => asset);
    }

    get<V = any>(id: AssetID): Asset<V> | undefined {
        return this.registry.get(id) as Asset<V> | undefined;
    }

    holder<V = any>(id: AssetID): Holder<Asset<V>> {
        return this.registry.getDeferred(id) as Holder<Asset<V>>;
    }

    /** Fraction of registered assets loaded, for loading screens. */
    get progress(): number {
        const list = this.registry.getList();
        if (list.length === 0) return 1;
        let loaded = 0;
        for (let i = 0; i < list.length; i++)
            if (list[i]!.value.loaded) loaded++;
        return loaded / list.length;
    }
}
