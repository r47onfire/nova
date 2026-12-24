import { expect, test } from "bun:test";
import Nova from "../src";
import { Screen } from "../src/app/Screen";
import { RegistryRegistry } from "../src/registry";

const dummyRR = new RegistryRegistry("nova");
const DUMMY_GAME = {
    gameId: "nova",
    components: dummyRR.createBuiltin("component", { synced: true }),
    decoders: {},
    registerDecoder(target, name, decoder) {
        (this.decoders[target] ??= {})[name] = decoder;
    },
    emit(name, arg = undefined) {},
} satisfies Partial<Nova> as Nova;

test("screen owns registries, scripting VM, and unloads on close", () => {
    const screen = new Screen(DUMMY_GAME, { modId: "beepbox" });
    expect(screen.modId).toBe("beepbox");
    expect(screen.scripting).toBeDefined();
    expect(screen.components).toBeDefined();
    let unloaded = false;
    screen.trackAsset({ id: 1 }, () => {
        unloaded = true;
    });
    screen.close();
    expect(unloaded).toBe(true);
});

test("sub-screen can share parent scripting and registries", () => {
    const parent = new Screen(DUMMY_GAME, { modId: "aelith" });
    const child = new Screen(DUMMY_GAME, {
        modId: "aelith",
        scripting: parent.scripting,
        rr: parent.rr,
    });
    expect(child.scripting).toBe(parent.scripting);
    expect(child.components).toBe(parent.components);
});
