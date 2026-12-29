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

/**
 * A system driven by one component id: `add` when an entity gains the comp,
 * `remove` when it loses it (unuse/destroy). Init also scans entities that
 * already have the comp, so registering/replacing a system mid-game picks up
 * existing entities; destroy removes every tracked entity, so replacing a
 * system hands its entities to the replacement cleanly.
 *
 * Entity events reach the screen as [arg, obj] (see GameObj.emit), which is
 * what onF filters on: onF("use", compID, obj => ...).
 */
export abstract class ComponentSystem<T> extends System {
    #compID: CompID;
    #eventHandlers: EventSubscriptionController[] = [];
    #objects = new Set<GameObj<T>>();
    constructor(component: CompID) {
        super();
        this.#compID = component;
    }
    init(screen: Screen) {
        this.#eventHandlers.push(
            screen.onF("use", this.#compID, (obj) =>
                this.#add(obj as GameObj<T>),
            ),
        );
        this.#eventHandlers.push(
            screen.onF("unuse", this.#compID, (obj) =>
                this.#remove(obj as GameObj<T>),
            ),
        );
        const existing = screen.getByComp(this.#compID);
        for (let i = 0; i < existing.length; i++)
            this.#add(existing[i] as GameObj<T>);
    }
    destroy() {
        while (this.#eventHandlers.length) this.#eventHandlers.pop()!.stop();
        const objects = [...this.#objects];
        for (let i = 0; i < objects.length; i++) this.#remove(objects[i]!);
    }
    #add(obj: GameObj<T>) {
        if (this.#objects.has(obj)) return;
        this.add(obj); // if this throws, the object stays untracked
        this.#objects.add(obj);
    }
    #remove(obj: GameObj<T>) {
        if (!this.#objects.delete(obj)) return;
        this.remove(obj);
    }
    abstract add(obj: GameObj<T>): void;
    abstract remove(obj: GameObj<T>): void;
}
