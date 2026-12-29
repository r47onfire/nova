import {
    BackolonError,
    type BackolonErrorMessageKey,
} from "@r47onfire/backolon";
import type { NestedCatalog } from "@r47onfire/lyra";
import { ORPHAN_NAMESPACE } from "./registry";

/**
 * Nova's errors are Backolon errors: a Backolon program can catch them, and
 * their messages translate through the same catalog mechanism under the "nova."
 * prefix. Keys are added to BackolonErrorArgs by declaration merging
 * (BackolonErrorArgs is an interface for exactly this).
 */
declare module "@r47onfire/backolon" {
    interface BackolonErrorArgs {
        "nova.registry.unbound_holder": [id: string];
        "nova.registry.duplicate": [id: string, registry: string];
        "nova.registry.pinned": [id: string, registry: string];
        "nova.registry.no_entry": [id: string, registry: string];
        "nova.registry.not_serializable": [id: string, registry: string];
        "nova.id.invalid": [id: string];
        "nova.id.reserved_namespace": [id: string, namespace: string];
        "nova.comp.abstract": [];
        "nova.api.no_input": [];
        "nova.api.unknown_component": [id: string];
    }
}

/** English messages for Nova's error keys, merged into the host catalog. */
export const novaEnglish: NestedCatalog<
    Extract<BackolonErrorMessageKey, `nova.${string}`>
> = {
    nova: {
        registry: {
            unbound_holder:
                "holder for {0} is not bound: nothing has registered that id (yet)",
            duplicate:
                "{0} is already registered in {1}; remove it before re-registering",
            pinned: "cannot remove pinned entry {0} from {1}",
            no_entry: "no entry {0} in registry {1}",
            not_serializable:
                "value for {0} in persistent registry {1} is not JSON-serializable",
        },
        id: {
            invalid: 'invalid id {0}: expected "namespace:path"',
            reserved_namespace: `id {0} is in the reserved ${JSON.stringify(ORPHAN_NAMESPACE)} namespace`,
        },
        comp: {
            abstract: "can't instantiate Comp directly",
        },
        api: {
            no_input: "Backolon under Nova cannot read input",
            unknown_component: "no component registered as {0} on this screen",
        },
    },
};

/** An error from Nova itself, catchable from Backolon. */
export class NovaError extends BackolonError {}
