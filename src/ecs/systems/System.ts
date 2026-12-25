import { EventSubscriptionController } from "@r47onfire/game-math";
import type { Screen } from "../../app/Screen";
import { Renderer } from "../../rendering/Renderer";
import { CompID } from "../components/Comp";
import type { Id } from "../../registry/Id";
import { GameObj } from "../entity/GameObjType";

/** Id of a system in the game's system registry (`game.systems`). */
export type SystemID = Id<"nova:system">;

export abstract class System {
    abstract init(screen: Screen<any, any, any>): void;
    abstract destroy(): void;
    beforeUpdate(dt: number) {}
    afterUpdate(dt: number) {}
    beforeDraw(renderer: Renderer) {}
    afterDraw(renderer: Renderer) {}
    beforeFixedTick(dt: number) {}
    afterFixedTick(dt: number) {}
}

export abstract class ComponentSystem<T> extends System {
    #compID: CompID;
    #eventHandlers: EventSubscriptionController[] = [];
    constructor(component: CompID) {
        super();
        this.#compID = component;
    }
    init(screen: Screen) {
        this.#eventHandlers.push(
            screen.onF("use", this.#compID, (obj) =>
                this.add(obj as GameObj<T>),
            ),
        );
        this.#eventHandlers.push(
            screen.onF("unuse", this.#compID, (obj) =>
                this.remove(obj as GameObj<T>),
            ),
        );
    }
    destroy() {
        while (this.#eventHandlers.length) this.#eventHandlers.pop()!.stop();
    }
    abstract add(obj: GameObj<T>): void;
    abstract remove(obj: GameObj<T>): void;
}
