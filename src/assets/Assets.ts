import type Nova from "..";
import type { Screen } from "../app/Screen";
import type { Id } from "../registry/Id";
import { Holder, Registry } from "../registry";
import { Sprite } from "../rendering/Sprite";
import { Texture } from "../rendering/Texture";

export type AssetID = Id<"nova:asset">;

/**
 * Asset kinds and their loaded types. One unified registry holds every asset;
 * the kind is what carries the type. Mods add kinds by declaration merging into
 * this interface and registering a loader.
 */
export interface AssetKinds {
    sprite: Sprite;
    texture: Texture;
    image: ImageBitmap;
    json: unknown;
    text: string;
    sound: AudioBuffer;
}

export type AssetKind = keyof AssetKinds;

export interface Asset<K extends AssetKind = AssetKind> {
    id: AssetID;
    kind: K;
    src: string;
    /** Resolves with the loaded value; rejects on load failure. */
    promise: Promise<AssetKinds[K]>;
    value?: AssetKinds[K];
    loaded: boolean;
    error?: unknown;
}

export type AssetLoader<K extends AssetKind> = (
    game: Nova,
    src: string,
    options?: unknown,
) => Promise<AssetKinds[K]>;

/**
 * Unified, strongly-typed asset loading (Kaplay-shaped, registry-backed).
 * `load(id, "sprite", src)` returns Promise<Sprite>; the asset itself is
 * registered immediately so holders bind before it finishes loading, and the
 * entry is replaced/mutated in place when it arrives.
 */
export class Assets {
    readonly registry: Registry<Asset>;
    #loaders = new Map<string, AssetLoader<any>>();
    #root = "";

    constructor(private game: Nova) {
        this.registry = game.rr.createBuiltin<Asset>("asset", {
            synced: true,
        });
        this.defineLoader("image", async (_game, src) => {
            const response = await fetch(src);
            if (!response.ok)
                throw new Error(`load ${src}: ${response.status}`);
            return createImageBitmap(await response.blob());
        });
        this.defineLoader("json", async (_game, src) => {
            const response = await fetch(src);
            if (!response.ok)
                throw new Error(`load ${src}: ${response.status}`);
            return response.json();
        });
        this.defineLoader("text", async (_game, src) => {
            const response = await fetch(src);
            if (!response.ok)
                throw new Error(`load ${src}: ${response.status}`);
            return response.text();
        });
        // sprite/texture/sound loaders register from rendering/audio once
        // the texture packer and sound system land.
    }

    /** Prefix prepended to relative srcs (Kaplay's loadRoot). */
    setRoot(root: string): void {
        this.#root = root;
    }

    defineLoader<K extends AssetKind>(kind: K, loader: AssetLoader<K>): void {
        this.#loaders.set(kind, loader);
    }

    load<K extends AssetKind>(
        id: AssetID,
        kind: K,
        src: string,
        options?: unknown,
        screen?: Screen,
    ): Promise<AssetKinds[K]> {
        const loader = this.#loaders.get(kind);
        if (!loader) throw new Error(`no loader for asset kind "${kind}"`);
        const fullSrc =
            this.#root && !/^(https?:|data:|blob:|\/)/.test(src)
                ? this.#root + src
                : src;
        const asset: Asset<K> = {
            id,
            kind,
            src: fullSrc,
            loaded: false,
            promise: undefined as any,
        };
        asset.promise = loader(this.game, fullSrc, options).then(
            (value) => {
                asset.value = value;
                asset.loaded = true;
                this.game.emit("loaded", undefined);
                return value;
            },
            (error) => {
                asset.error = error;
                this.game.emit("loaderror", [id, error]);
                throw error;
            },
        );
        this.registry.remove(id);
        this.registry.register(id, asset as Asset);
        if (screen) void screen.trackLoading(asset.promise.catch(() => {}));
        return asset.promise;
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
