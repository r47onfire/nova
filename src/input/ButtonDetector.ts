import { isString } from "lib0/function.js";
import { ButtonCombo, Input, InputID } from "./types/bindingTypes";

export class ButtonDetector<TButton extends InputID> {
    constructor() {
        this.reset();
    }
    // map of mod key --> down state
    #mods = new Map<Input, boolean>();
    // map of commit key --> checkers for this commit key. Arrays, not
    // Set/Map, so #press/#release can index-iterate with no iterator.
    #committers = new Map<
        Input,
        [toCheck: Input[], buttons: [button: TButton, mods: Input[]][]]
    >();
    #buttonsUsed = new Set<TButton>();
    bind(button: TButton, bindings: ButtonCombo[]) {
        // clear out old binding
        const modsToClear = new Set<Input>();
        for (var { 0: check, 1: btns } of this.#committers.values()) {
            for (let i = 0; i < btns.length; i++) {
                if (btns[i]![0] !== button) continue;
                const mods = btns[i]![1];
                for (let j = 0; j < mods.length; j++) {
                    const at = check.indexOf(mods[j]!);
                    if (at >= 0) {
                        check.splice(at, 1);
                        modsToClear.add(mods[j]!);
                    }
                }
                btns.splice(i, 1);
                break;
            }
        }
        // install new one
        for (const b of bindings) {
            const mods = isString(b) ? [b] : (b as Input[]);
            const committer = mods.pop()!;
            // add checking on the old mod keys
            for (const m of mods) {
                modsToClear.delete(m);
                if (!this.#mods.has(m)) this.#mods.set(m, false);
            }

            // install new buttons
            if (!this.#committers.has(committer)) {
                this.#committers.set(committer, [[...mods], [[button, mods]]]);
            } else {
                const e = this.#committers.get(committer)!;
                for (const m of mods) if (!e[0].includes(m)) e[0].push(m);
                e[1].push([button, mods]);
            }
        }
        // cleanup
        modsToClear.forEach((m) => this.#mods.delete(m));
        console.log({ committers: this.#committers, mods: this.#mods });
    }
    /**
     * Returns the names of the buttons that were triggered by this input being
     * pressed.
     */
    /** Scratch reused by #press/#release; consumed before the next call. */
    #scratch: TButton[] = [];
    #press(input: Input): TButton[] {
        if (this.#mods.has(input)) {
            this.#mods.set(input, true);
        }
        const commit = this.#committers.get(input);
        const pressedButtons = this.#scratch;
        pressedButtons.length = 0;
        if (commit) {
            const { 0: toCheck, 1: buttons } = commit;
            options: for (let i = 0; i < buttons.length; i++) {
                const { 0: button, 1: mods } = buttons[i]!;
                for (let j = 0; j < toCheck.length; j++) {
                    const mod = toCheck[j]!;
                    if (this.#mods.get(mod) !== mods.includes(mod)) {
                        continue options;
                    }
                }
                this.#buttonsUsed.add(button);
                pressedButtons.push(button);
            }
        }
        return pressedButtons;
    }
    /**
     * Returns the names of the buttons that were un-triggered by this input
     * being released.
     */
    #release(input: Input): TButton[] {
        if (this.#mods.has(input)) {
            this.#mods.set(input, false);
        }
        const commit = this.#committers.get(input);
        const canceledButtons = this.#scratch;
        canceledButtons.length = 0;
        if (commit) {
            const buttons = commit[1];
            for (let i = 0; i < buttons.length; i++) {
                const button = buttons[i]![0];
                this.#buttonsUsed.delete(button) &&
                    canceledButtons.push(button);
            }
        }
        return canceledButtons;
    }
    #currentValues = new Map<Input, number>();
    #trackingValues = new Map<Input, TButton[]>();
    values = new Map<TButton, number>();
    result: [
        pressed: TButton[],
        released: TButton[],
        down: Map<TButton, number>,
    ] = [[], [], new Map()];
    send(input: Input, value: number) {
        const oldValue = this.#currentValues.get(input) ?? 0;
        this.#currentValues.set(input, value);
        const {
            values,
            result: { 0: pressed, 1: released, 2: down },
        } = this;
        if (value > 0 && oldValue <= 0) {
            const werePressed = this.#press(input);
            let tracking = this.#trackingValues.get(input);
            if (!tracking) this.#trackingValues.set(input, (tracking = []));
            for (let i = 0; i < werePressed.length; i++) {
                const item = werePressed[i]!;
                if (!tracking.includes(item)) tracking.push(item);
                pressed.push(item);
            }
        } else if (value <= 0 && oldValue > 0) {
            const wereReleased = this.#release(input);
            const tracking = this.#trackingValues.get(input);
            for (let i = 0; i < wereReleased.length; i++) {
                const item = wereReleased[i]!;
                if (tracking) {
                    const at = tracking.indexOf(item);
                    if (at >= 0) tracking.splice(at, 1);
                }
                down.set(item, value);
                values.set(item, value);
                released.push(item);
            }
        }
        const tracking = this.#trackingValues.get(input);
        if (tracking) {
            for (let i = 0; i < tracking.length; i++) {
                down.set(tracking[i]!, value);
                values.set(tracking[i]!, value);
            }
        }
    }
    reset() {
        const { 0: pressed, 1: released, 2: down } = this.result;
        pressed.length = released.length = 0;
        down.clear();
    }
}
