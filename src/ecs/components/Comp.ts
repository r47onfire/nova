import { NovaError } from "../../errors";
import type { Holder, Id, Registry } from "../../registry";
import { Renderer } from "../../rendering/Renderer";
import { GameObj } from "../entity/GameObjType";

export interface _hascomponents {
    components: Registry<CompCtor>;
}

/** Id of a component definition in the nova:component registry. */
export type CompID = Id<"nova:component">;

/**
 * A component constructor: what a mod registers, as opposed to a Comp instance
 * on a game object. Constructors live in the registry so saves can name a
 * component by id and reconstruct it; if the defining mod is gone, the save's
 * state blob is preserved by a placeholder until it registers again.
 *
 * There is deliberately no definition wrapper carrying `require`: requirements
 * (including the trait requirements of #18) live on the Comp instance and are
 * checked when it is added to a game object, since only then is it known which
 * object it is being added to and what that object already provides.
 */
export type CompCtor = new (...args: any[]) => Comp;

/**
 * Register a component constructor in a game's component registry
 * (`game.components`, keyed `${gameId}:component`) and return a holder for it.
 * Registries live on the Nova/GAME object, not in module globals, so the game
 * is an explicit parameter.
 */
export function defineComp(
    game: _hascomponents,
    id: CompID,
    ctor: CompCtor,
): Holder<CompCtor> {
    return game.components.register(id, ctor);
}

export abstract class Comp {
    constructor(
        public id: CompID,
        public require: CompID[] = [],
    ) {
        if (new.target === Comp) {
            throw new NovaError("nova.comp.abstract", []);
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
