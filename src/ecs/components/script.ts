import { GameObj } from "../entity/GameObjType";
import { Comp } from "./Comp";

/** Temp stub factory to help with testing scripts */
export const script = (
    onUpdate: (obj: GameObj, dt: number) => void,
    onDestroy?: (obj: GameObj) => void,
): Comp =>
    new (class extends Comp {
        constructor() {
            super("nova:script");
        }
        override update(this: GameObj, dt: number) {
            onUpdate(this, dt);
        }
        override cleanup(this: GameObj) {
            onDestroy?.(this);
        }
    })();
