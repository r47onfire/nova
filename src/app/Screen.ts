import { GameObjRaw } from "../ecs/entity/GameObj";
import { App } from "./App";

/**
 * A screen within an app: owns its own root object. Screens stack (Kaplay
 * scene-stack style); roots stay alive while stacked.
 */
export abstract class Screen {
    readonly root: GameObjRaw;
    constructor(readonly app: App) {
        this.root = new GameObjRaw(app.GAME, null as any, 0, [], []);
    }
    /** Called when this screen becomes the top of the stack. */
    abstract onEnter?(): void;
    /** Called when another screen is pushed over this one, or it is popped. */
    abstract onExit?(): void;
    destroy(): void {
        this.root.destroy();
    }
}
