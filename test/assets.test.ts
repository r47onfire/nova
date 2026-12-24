import { expect, test } from "bun:test";
import { Assets } from "../src/assets/Assets";
import { RegistryRegistry } from "../src/registry";

function fakeAssets() {
    const rr = new RegistryRegistry("test");
    const game: any = {
        decoders: new Map(),
        registerDecoder(name: string, decoder: any) {
            this.decoders.set(name, decoder);
        },
    };
    const screen: any = { rr, emit() {} };
    return { game, assets: new Assets(game, {} as any, screen) };
}

test("load runs the named decoder and registers the asset first", async () => {
    const { game, assets } = fakeAssets();
    let calls = 0;
    game.registerDecoder("text", async (_ctx: any, id: string, data: any) => {
        calls++;
        // Asset is already registered while decoding.
        expect(assets.get(id as any)).toBeDefined();
        expect(assets.progress).toBe(0);
        return `decoded:${data}`;
    });
    const asset = await assets.load("test:hi", "text", "hi.txt");
    expect(asset.value).toBe("decoded:hi.txt");
    expect(asset.loaded).toBe(true);
    expect(assets.progress).toBe(1);
    // Same id again: existing asset, no second decode.
    const again = await assets.load("test:hi", "text", "hi.txt");
    expect(again).toBe(asset);
    expect(calls).toBe(1);
});

test("unknown decoder throws naming the plugin", () => {
    const { assets } = fakeAssets();
    expect(() =>
        assets.load("test:x", "gif" as any, "x.gif"),
    ).toThrow(/no decoder "gif"/);
});
