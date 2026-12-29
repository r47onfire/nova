import { Vec2 } from "@r47onfire/game-math";
import { NovaPlugin } from "../../Plugin";
import { PhysicsSystem } from "./PhysicsSystem";

/**
 * Provides the nova:physics system (game-math World) on every screen. Installed
 * through the plugin loadScreen hook: Screen's constructor runs it for screens
 * created after plug(), and plug() runs it for screens that already exist -- no
 * created_screen subscription to maintain here.
 */
export const physicsPlugin = (gravity = new Vec2(0, 980)): NovaPlugin => ({
    id: "nova:physics",
    load() {},
    loadScreen(screen) {
        if (!screen.systems.has("nova:physics"))
            screen.system("nova:physics", new PhysicsSystem(gravity));
    },
});
