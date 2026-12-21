import { expect, test } from "bun:test";
import Nova from "../src";
import { App } from "../src/app/App";
import { Screen } from "../src/app/Screen";

const DUMMY_GAME = {
    emit(name, arg = undefined) {},
} satisfies Partial<Nova> as Nova;

class DummyScreen extends Screen {
    onEnter = undefined;
    onExit = undefined;
}

test("app screens stack, close unloads assets and screens", () => {
    const app = new App(DUMMY_GAME);
    const a = app.pushScreen(new DummyScreen(app));
    const b = app.pushScreen(new DummyScreen(app));
    expect(app.screen).toBe(b);
    expect(app.popScreen()).toBe(b);
    expect(app.screen).toBe(a);
    let unloaded = false;
    app.trackAsset({ id: 1 }, () => {
        unloaded = true;
    });
    app.close();
    expect(unloaded).toBe(true);
    expect(app.screens.length).toBe(0);
    // app is destroyed
    expect(() => app.close()).toThrowError();
});
