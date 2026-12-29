import { BodyComp } from "./BodyComp";
import { CompFactory, CompID } from "./Comp";
import { script } from "./script";
import { SpriteComp } from "./SpriteComp";

/** Component factories Nova registers by default on every screen. */
export const DEFAULT_COMPONENTS: Readonly<
    Record<CompID & `nova:${string}`, CompFactory>
> = {
    "nova:sprite": SpriteComp,
    "nova:body": BodyComp,
    "nova:script": script,
};
