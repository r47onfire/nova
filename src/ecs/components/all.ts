import { CompCtor, CompID } from "./Comp";

/**
 * Component constructors Nova registers by default at creation. Empty for now:
 * the first defaults land with the physics/pos components.
 */
export const DEFAULT_COMPONENTS: Readonly<
    Record<CompID & `nova:${string}`, CompCtor>
> = {
    // TODO
};
