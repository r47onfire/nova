import type { Holder, Id, Registry } from "../../registry";
import { Renderer } from "../../rendering/Renderer";
import { GameObj } from "../entity/GameObjType";

/** Id of a component definition in the nova:component registry. */
export type CompID = Id<"nova:component">;

/**
 * A component definition: what a mod registers, as opposed to a Comp instance
 * on a game object. Definitions live in the registry so saves can name a
 * component by id and reconstruct it through `create`; if the defining mod is
 * gone, the save's state blob is preserved by a placeholder until the
 * definition registers again.
 */
export interface CompDef {
    require?: CompID[];
    create: (...args: any[]) => Comp;
}

/**
 * Register a component definition in a game's component registry
 * (`game.components`, keyed `${gameId}:component`) and return a holder for it.
 * Registries live on the Nova/GAME object, not in module globals, so the game
 * is an explicit parameter.
 */
export function defineComp(
    game: { components: Registry<CompDef> },
    id: CompID,
    def: CompDef,
): Holder<CompDef> {
    return game.components.register(id, def);
}

export abstract class Comp {
    constructor(
        public id: CompID,
        public require: CompID[] = [],
    ) {
        if (new.target === Comp) {
            throw new Error("can't instantiate Comp directly");
        }
    }
    // static fromState(data: JSONValue): Comp {
    //     throw new Error(`${stringify(this.prototype.id)} has no fromSerialized() implementation`);
    // }
    init(this: GameObj): void {}
    update(this: GameObj, dt: number): void {}
    fixedTick(this: GameObj, dt: number): void {}
    draw(this: GameObj, renderer: Renderer): void {}
    cleanup(this: GameObj): void {}
    inspect(this: GameObj): string | undefined {
        return undefined;
    }
    drawInspect(this: GameObj, renderer: Renderer): void {}
    // getState(this: GameObj): JSONValue {
    //     this.GAME.bluescreen("missing component getState()");
    // }
}
export const allCompKeys = (comp: Comp): (string | symbol)[] => {
    const allKeys = [];
    while (comp !== Comp.prototype) {
        allKeys.push(
            ...Reflect.ownKeys(comp).filter((x) => x !== "constructor"),
        );
        comp = Reflect.getPrototypeOf(comp) as Comp;
    }
    return allKeys;
};

export const getPropertyDescriptor = (
    obj: any,
    name: PropertyKey,
): PropertyDescriptor | null => {
    while (obj) {
        const descriptor = Reflect.getOwnPropertyDescriptor(obj, name);
        if (descriptor) return descriptor;
        obj = Reflect.getPrototypeOf(obj);
    }
    return null;
};

export const isCompDescriptor = (property: PropertyKey) => {
    return (
        property === "id" ||
        property === "require" ||
        property in Comp.prototype
    );
};

export type AlreadyBoundComp = {
    [K in keyof Comp]: Comp[K] extends (
        this: GameObj,
        ...args: infer A
    ) => infer R
        ? (...args: A) => R
        : Comp[K];
};
