import { expect, test } from "bun:test";
import { Assets } from "../src/assets/Assets";
import { RegistryRegistry } from "../src/registry";

function fakeAssets() {
    const rr = new RegistryRegistry("test");
    const game: any = {
        decoders: {} as Record<string, Record<string, any>>,
        registerDecoder(target: string, name: string, decoder: any) {
            (this.decoders[target] ??= {})[name] = decoder;
        },
    };
    const screen: any = { rr, emit() {} };
    return { game, assets: new Assets(game, screen) };
}

test("load runs the named decoder and registers the asset first", async () => {
    const { game, assets } = fakeAssets();
    let calls = 0;
    game.registerDecoder(
        "nova:text",
        "url",
        async (_game: any, _assets: any, id: string, data: any) => {
            calls++;
            // Asset is already registered while decoding.
            expect(assets.get(id as any)).toBeDefined();
            expect(assets.progress).toBe(0);
            return `decoded:${data}`;
        },
    );
    const asset = await assets.load("test:hi", "nova:text", "url", "hi.txt");
    expect(asset.value).toBe("decoded:hi.txt");
    expect(asset.loaded).toBe(true);
    expect(assets.progress).toBe(1);
    // Same id again: existing asset, no second decode.
    const again = await assets.load("test:hi", "nova:text", "url", "hi.txt");
    expect(again).toBe(asset);
    expect(calls).toBe(1);
});

test("unknown decoder throws naming the plugin", () => {
    const { assets } = fakeAssets();
    expect(() =>
        assets.load("test:x", "nova:sprite", "gif" as any, "x.gif"),
    ).toThrow(/no decoder "gif" for nova:sprite/);
});
