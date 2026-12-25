import { objectEntries } from "@r47onfire/backolon";
import { isArray } from "lib0/array";
import type { Screen } from "../app/Screen";
import type Nova from "../index";
import { Holder, Registry } from "../registry";
import type { Id } from "../registry/Id";
import { PackSpriteOpt } from "../rendering/Renderer";
import { SpriteID } from "../rendering/Sprite";
import { TexFilter } from "../rendering/Texture";

export type AssetID = Id<"nova:asset">;

/**
 * Decoders by name: what data each takes and what value it produces. `load(id,
 * decoder, data)` is typed off this interface; plugins add decoders (e.g.
 * "gif") by declaration merging here and registering the implementation with
 * `game.registerDecoder`.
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
            data:
                | (string | URL)[]
                | { srcs: (string | URL)[]; filter?: TexFilter };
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
    };
}

export type DecoderTarget = keyof AssetDecoders;
export type DecoderName<T extends DecoderTarget> = keyof AssetDecoders[T];

/**
 * The {data, value} spec of one decoder. The conditional is kind of redundant
 * but it is necessary because Typescript is stupid.
 */
export type DecoderSpec<
    T extends DecoderTarget,
    D extends DecoderName<T>,
> = AssetDecoders[T][D] extends { data: infer Data; value: infer Value }
    ? { data: Data; value: Value }
    : never;

/**
 * A decoder turns data into a value, registering whatever it produces (packed
 * sprites, frames) in the target registry along the way. The Asset itself is
 * registered by `load` before decoding starts.
 */
export type Decoder<
    T extends DecoderTarget = DecoderTarget,
    D extends DecoderName<T> = DecoderName<T>,
> = (
    game: Nova,
    assets: Assets,
    id: AssetID,
    data: DecoderSpec<T, D>["data"],
) => Promise<DecoderSpec<T, D>["value"]>;

/**
 * Fetch helpers for decoders, resolved against the asset root. Import these
 * instead of reimplementing URL/error handling per decoder.
 */
export const fetchChecked = async (
    assets: Assets,
    src: string | URL,
): Promise<Response> => {
    const url = new URL(src, assets.root);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`load ${url}: ${response.status}`);
    return response;
};
export const fetchBitmap = async (
    assets: Assets,
    src: string | URL,
): Promise<ImageBitmap> =>
    createImageBitmap(await (await fetchChecked(assets, src)).blob());
export const fetchJSON = async <T = any>(
    assets: Assets,
    src: string | URL,
): Promise<T> => (await fetchChecked(assets, src)).json();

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
        this.promise = Promise.resolve()
            .then(load)
            .then(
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

const builtinDecoders: {
    [T in DecoderTarget]: { [D in DecoderName<T>]: Decoder<T, D> };
} = {
    "nova:sprite": {
        img: async (game, assets, id, data) => {
            const { src, ...opt } =
                typeof data === "string" || data instanceof URL
                    ? { src: data }
                    : data;
            game.gfx.packSprite(
                id as SpriteID,
                await fetchBitmap(assets, src),
                opt,
            );
            return id as SpriteID;
        },
        sheet: async (game, assets, id, data) => {
            const { src, ...opt } = data;
            game.gfx.packSprite(
                id as SpriteID,
                await fetchBitmap(assets, src),
                opt,
            );
            return id as SpriteID;
        },
        imgs: async (game, assets, id, data) => {
            if (isArray(data)) data = { srcs: data };
            for (let i = 0; i < data.srcs.length; i++) {
                // TODO: Promise.allSettled
                const bitmap = await fetchBitmap(assets, data.srcs[i]!);
                game.gfx.packSprite(`${id}/${i}` as SpriteID, bitmap, {
                    filter: data.filter,
                });
                if (i === 0)
                    game.gfx.packSprite(id as SpriteID, bitmap, {
                        filter: data.filter,
                    });
            }
            return id as SpriteID;
        },
        // aseprite: async (game, assets, id, data) => {
        //     const [bitmap, json] = await Promise.all([
        //         fetchBitmap(assets, data.image),
        //         fetchJSON(assets, data.json),
        //     ]);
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
        //     game.gfx.packFrames(id as SpriteID, bitmap, frames, data.filter);
        //     return id as SpriteID;
        // },
    },
    "nova:text": {
        url: async (_game, assets, _id, data) =>
            (await fetchChecked(assets, data)).text(),
    },
};

/**
 * Unified asset loading: `load(id, decoder, data)`. Decoders live on the Nova
 * instance (`game.decoders`), provided by core and by plugins via plug(); each
 * screen has its own asset registry (shared with sub-screens through
 * ScreenOptions) for progress and holder binding.
 */
export class Assets {
    readonly registry: Registry<Asset>;
    #root = new URL(document.baseURI);
    #game: Nova;
    #screen: Screen;

    constructor(game: Nova, screen: Screen<any, any, any>) {
        this.#game = game;
        this.#screen = screen;
        this.registry = screen.rr.getBuiltin<Asset>("asset", {
            synced: true,
        });
        // widen because typescript is stupid
        for (const [target, decoders] of objectEntries(
            builtinDecoders as Record<
                string,
                Record<string, Decoder<any, any>>
            >,
        ))
            for (const [name, decoder] of objectEntries(decoders))
                game.registerDecoder(
                    target as DecoderTarget,
                    name as never,
                    decoder,
                );
    }

    /** Base URL relative srcs resolve against (Kaplay's loadRoot). */
    get root(): URL {
        return this.#root;
    }
    set root(root: string | URL) {
        this.#root = new URL(root, document.baseURI);
    }

    /**
     * Load an asset: registers the Asset immediately (holders bind, progress
     * counts it), then runs the named decoder on `data`. Loading an id that is
     * already registered returns the existing Asset instead of decoding twice.
     */
    load<T extends DecoderTarget, D extends DecoderName<T>>(
        target: T,
        id: AssetID,
        decoder: D,
        data: DecoderSpec<T, D>["data"],
    ): Promise<Asset<DecoderSpec<T, D>["value"]>> {
        const existing = this.registry.get(id);
        if (existing) return existing.promise.then(() => existing);
        const decode = this.#game.decoders[target]?.[decoder as string];
        if (!decode)
            throw new Error(
                `no decoder "${String(decoder)}" for ${target} (is the plugin that provides it loaded?)`,
            );
        const asset = new Asset(
            id,
            `${target}/${String(decoder)}`,
            () => decode(this.#game, this, id, data),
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
