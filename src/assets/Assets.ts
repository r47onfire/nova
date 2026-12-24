import type { Screen } from "../app/Screen";
import type Nova from "../index";
import { Holder, Registry } from "../registry";
import type { Id } from "../registry/Id";
import { Font } from "../rendering/FontFormat";
import { PackSpriteOpt, Renderer } from "../rendering/Renderer";
import { SpriteID } from "../rendering/Sprite";

export type AssetID = Id<"nova:asset">;

/**
 * Asset kinds and their loaded types. One unified registry holds every asset;
 * the kind is what carries the type. Mods add kinds by declaration merging into
 * this interface and registering a loader. There is no generic "json" kind -- a
 * JSON asset has a format, so it gets its own kind (e.g. "tilemap") whose
 * loader parses and validates it.
 */
export interface AssetKinds {
    sprite: SpriteID;
    font: Font;
    image: ImageBitmap;
    text: string;
    sound: AudioBuffer;
    music: HTMLAudioElement;
}

export type AssetKind = keyof AssetKinds;

/** One asset, Kaplay-style: registered immediately, fills in on load. */
export class Asset<K extends AssetKind = AssetKind> {
    value?: AssetKinds[K];
    loaded = false;
    error?: unknown;
    readonly promise: Promise<AssetKinds[K]>;

    constructor(
        readonly id: AssetID,
        readonly kind: K,
        readonly src: URL,
        load: () => Promise<AssetKinds[K]>,
        onLoaded: () => void,
        onError: (error: unknown) => void,
    ) {
        this.promise = load().then(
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

export type AssetLoader<K extends AssetKind> = (
    game: Nova,
    renderer: Renderer,
    id: AssetID,
    src: URL,
    options?: unknown,
) => Promise<AssetKinds[K]>;

/**
 * Unified, strongly-typed asset loading. Each screen has its own asset
 * registry, shared with sub-screens by passing it in ScreenOptions like
 * scripting/rr. `load(id, "sprite", src)` returns Promise<SpriteID>; the Asset
 * registers immediately so holders bind before it finishes loading.
 */
export class Assets {
    readonly registry: Registry<Asset>;
    #loaders = new Map<string, AssetLoader<any>>();
    #root = new URL(document.baseURI);
    #game: Nova;
    #renderer: Renderer;
    #screen: Screen;

    constructor(
        game: Nova,
        renderer: Renderer,
        screen: Screen,
    ) {
        this.#game = game;
        this.#renderer = renderer;
        this.#screen = screen;
        this.registry = screen.rr.getBuiltin<Asset>("asset", { synced: true });
        this.defineLoader("image", async (_game, _renderer, _id, src) => {
            const response = await fetch(src);
            if (!response.ok)
                throw new Error(`load ${src}: ${response.status}`);
            return createImageBitmap(await response.blob());
        });
        this.defineLoader("text", async (_game, _renderer, _id, src) => {
            const response = await fetch(src);
            if (!response.ok)
                throw new Error(`load ${src}: ${response.status}`);
            return response.text();
        });
        this.defineLoader(
            "sprite",
            async (_game, renderer, id, src, options) => {
                const response = await fetch(src);
                if (!response.ok)
                    throw new Error(`load ${src}: ${response.status}`);
                const bitmap = await createImageBitmap(await response.blob());
                renderer.packSprite(
                    id as SpriteID,
                    bitmap,
                    options as PackSpriteOpt | undefined,
                );
                return id as SpriteID;
            },
        );
        // TODO: sound system items
    }

    /** Base URL relative srcs resolve against (Kaplay's loadRoot). */
    set root(root: string | URL) {
        this.#root = new URL(root, document.baseURI);
    }

    defineLoader<K extends AssetKind>(kind: K, loader: AssetLoader<K>): void {
        this.#loaders.set(kind, loader);
    }

    load<K extends AssetKind>(
        id: AssetID,
        kind: K,
        src: string | URL,
        options?: unknown,
    ): Promise<AssetKinds[K]> {
        const loader = this.#loaders.get(kind);
        if (!loader) throw new Error(`no loader for asset kind "${kind}"`);
        const url = new URL(src, this.#root);
        const asset = new Asset(
            id,
            kind,
            url,
            () => loader(this.#game, this.#renderer, id, url, options),
            () => this.#screen.emit("loaded"),
            (error) => this.#screen.emit("loaderror", [id, error]),
        );
        this.registry.remove(id);
        this.registry.register(id, asset as Asset);
        return asset.promise;
    }

    /** Load a sprite image, pack it into the atlas, register under `id`. */
    loadSprite(
        id: SpriteID,
        src: string | URL,
        options: PackSpriteOpt = {},
    ): Promise<SpriteID> {
        return this.load(id as AssetID, "sprite", src, options);
    }

    get<K extends AssetKind>(id: AssetID): Asset<K> | undefined {
        return this.registry.get(id) as Asset<K> | undefined;
    }

    holder<K extends AssetKind>(id: AssetID): Holder<Asset<K>> {
        return this.registry.getDeferred(id) as Holder<Asset<K>>;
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
