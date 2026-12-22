import { V2_ZERO, Vec2 } from "@r47onfire/game-math";
import { keys } from "lib0/object";
import Nova from "..";
import { Registry } from "../registry/Registry";
import { Renderer } from "../rendering/Renderer";
import { ButtonDetector } from "./ButtonDetector";
import { DirectionalInputMerger } from "./DirectionalInputMerger";
import { GamepadOptions, GamepadSource } from "./sources/gamepad/GamepadSource";
import { InputSource, InputType } from "./sources/InputSource";
import { KeyboardSource } from "./sources/KeyboardSource";
import { MouseButtonSource } from "./sources/MouseButtonSource";
import { MouseMoveSource } from "./sources/MouseMoveSource";
import { ScrollSource } from "./sources/ScrollSource";
import { TouchSource, TouchSourceOptions } from "./sources/TouchSource";
import {
    ButtonCombo,
    Input,
    InputID,
    InputSourceSemanticType,
    VirtualDirectionalInput,
} from "./types/bindingTypes";

/** Declarative input intent schema: intent id -> physical bindings. */
export interface InputSchema<
    TButton extends InputID,
    TStick extends InputID,
    TPointer extends InputID,
> {
    buttons?: Record<TButton, ButtonCombo[]>;
    sticks?: Record<TStick, (Input | VirtualDirectionalInput<TButton>)[]>;
    pointers?: Record<TPointer, Input[]>;
}

export interface InputManagerOptions<
    TButton extends InputID,
    TStick extends InputID,
    TPointer extends InputID,
>
    extends TouchSourceOptions, GamepadOptions {
    buttons?: Record<TButton, ButtonCombo[]>;
    sticks?: Record<TStick, (Input | VirtualDirectionalInput<TButton>)[]>;
    pointers?: Record<TPointer, Input[]>;
}

export interface InputEvents<
    TButton extends InputID,
    TStick extends InputID,
    TPointer extends InputID,
> {
    /** Runs once when the button is pressed */
    buttondown: [TButton, void];
    /** Runs once when the button is released */
    buttonup: [TButton, void];
    /**
     * Runs every frame while the button is pressed, called with the analog
     * value, which will be strictly > 0
     */
    buttonheld: [TButton, number];
    /** Runs every frame, with the clamped input motion vector */
    inputdelta: [TStick, Vec2];
    /**
     * Runs every frame that the pointer moved, with the screen-space pointed to
     * position
     */
    inputpoint: [TPointer, Vec2];
    /** Runs when a text input key is pressed */
    inputkey: string;
    /** Runs with the index of the gamepad that was connected */
    gamepadconnected: number;
    /** Runs with the index of the gamepad that was disconnected */
    gamepaddisconnected: number;
}

/**
 * Handles getting input from all sources and firing input events
 *
 * (e.g. key events, mouse events, gamepad events)
 */
export class InputManager<
    TButton extends InputID,
    TStick extends InputID,
    TPointer extends InputID,
> {
    /**
     * The binding registries (along with {@link sticks} and {@link pointers}),
     * keyed `${gameId}:input/button` (etc). They are the source of truth for
     * bindings: registering applies the binding, removing unbinds it, so a mod
     * can add or yank its inputs at runtime by registering directly. Not synced
     * -- bindings are local player settings.
     */
    readonly buttons: Registry<ButtonCombo[]>;
    readonly sticks: Registry<(Input | VirtualDirectionalInput<TButton>)[]>;
    readonly pointers: Registry<Input[]>;
    #buttonDetector = new ButtonDetector<TButton>();
    #directional = new DirectionalInputMerger<TButton, TStick, TPointer>();
    #game: Nova;
    // Map.forEach handlers, bound once: an inline arrow in update() would
    // allocate a closure every frame.
    #emitHeld = (value: number, name: TButton) => {
        if (value > 0) this.#game.emit("buttonheld", [name, value]);
    };
    #sendBtnValue = (value: number, name: TButton) => {
        this.#directional.sendBtn(name, value);
    };
    #emitDelta = (value: Readonly<Vec2>, name: TStick) => {
        this.#game.emit("inputdelta", [name, value]);
    };
    #emitMoved = (value: Vec2, name: TPointer) => {
        this.#game.emit("inputpoint", [name, value]);
    };
    /** Key is keyboard, mouse, gamepad, touch, etc */
    #sources: InputSource[];
    lastInputSrc: InputSourceSemanticType | undefined;
    constructor(
        game: Nova,
        options: InputManagerOptions<TButton, TStick, TPointer>,
        renderer: Renderer,
    ) {
        this.buttons = (this.#game = game).rr.createBuiltin("input/button");
        this.sticks = game.rr.createBuiltin("input/stick");
        this.pointers = game.rr.createBuiltin("input/pointer");
        this.buttons.on("register", (e) =>
            this.#buttonDetector.bind(e.id as TButton, e.value),
        );
        this.buttons.on("remove", (e) =>
            this.#buttonDetector.bind(e.lastId as TButton, []),
        );
        this.sticks.on("register", (e) =>
            this.#directional.bindDir(e.id as TStick, e.value),
        );
        this.sticks.on("remove", (e) =>
            this.#directional.bindDir(e.lastId as TStick, []),
        );
        this.pointers.on("register", (e) =>
            this.#directional.bindPos(e.id as TPointer, e.value),
        );
        this.pointers.on("remove", (e) =>
            this.#directional.bindPos(e.lastId as TPointer, []),
        );
        let i: number;
        const { buttons, sticks, pointers } = options;
        if (buttons) {
            const buttonNames = keys(buttons) as TButton[];
            for (i = 0; i < buttonNames.length; i++) {
                this.bindBtn(buttonNames[i]!, buttons[buttonNames[i]!]);
            }
        }
        if (sticks) {
            const stickNames = keys(sticks) as TStick[];
            for (i = 0; i < stickNames.length; i++) {
                this.bindDir(stickNames[i]!, sticks[stickNames[i]!]);
            }
        }
        if (pointers) {
            const pointerNames = keys(pointers) as TPointer[];
            for (i = 0; i < pointerNames.length; i++) {
                this.bindPos(pointerNames[i]!, pointers[pointerNames[i]!]);
            }
        }
        this.#sources = [
            new MouseMoveSource(renderer),
            new MouseButtonSource(renderer),
            new ScrollSource(renderer),
            new KeyboardSource(renderer),
            new TouchSource(renderer, options),
            new GamepadSource(game, options),
        ];
    }
    /** Bind (or rebind) a button. */
    bindBtn(button: TButton, binding: ButtonCombo[]) {
        this.buttons.remove(button);
        this.buttons.register(button, binding);
    }
    getBtnBinding(button: TButton) {
        return this.buttons.get(button);
    }
    getBtnValue(button: TButton) {
        return this.#buttonDetector.values.get(button) ?? 0;
    }
    /** Bind (or rebind) a stick. */
    bindDir(
        stick: TStick,
        binding: (Input | VirtualDirectionalInput<TButton>)[],
    ) {
        this.sticks.remove(stick);
        this.sticks.register(stick, binding);
    }
    getDirBinding(stick: TStick) {
        return this.sticks.get(stick);
    }
    getDirValue(stick: TStick) {
        return this.#directional.deltas.get(stick) ?? V2_ZERO;
    }
    /** Bind (or rebind) a pointer. */
    bindPos(pointer: TPointer, binding: Input[]) {
        this.pointers.remove(pointer);
        this.pointers.register(pointer, binding);
    }
    getPosBinding(pointer: TPointer) {
        return this.pointers.get(pointer);
    }
    getPosValue(pointer: TPointer) {
        return this.#directional.positions.get(pointer) ?? V2_ZERO;
    }
    /** Replace all bindings with a screen's schema (registries stay global). */
    applySchema(schema: InputSchema<TButton, TStick, TPointer> = {}): void {
        for (const id of [...this.buttons.keys()]) this.buttons.remove(id);
        for (const id of [...this.sticks.keys()]) this.sticks.remove(id);
        for (const id of [...this.pointers.keys()]) this.pointers.remove(id);
        const { buttons, sticks, pointers } = schema;
        if (buttons)
            for (const k of keys(buttons) as TButton[])
                this.bindBtn(k, buttons[k]);
        if (sticks)
            for (const k of keys(sticks) as TStick[])
                this.bindDir(k, sticks[k]);
        if (pointers)
            for (const k of keys(pointers) as TPointer[])
                this.bindPos(k, pointers[k]);
    }
    update(dt: number, width: number, height: number) {
        this.#buttonDetector.reset();
        this.#directional.reset();
        // Feed all the accumulated inputs
        let i: number, j: number;
        const sources = this.#sources;
        for (i = 0; i < sources.length; i++) {
            const source = sources[i]!;
            const {
                [InputType.SCALAR]: buttonEvents,
                [InputType.DIRECTION]: directionalEvents,
                [InputType.POINTER]: pointerEvents,
            } = source.poll();
            for (j = 0; j < buttonEvents.length; j++) {
                const { 0: type, 1: key, 2: value, 3: text } = buttonEvents[j]!;
                if (type) this.lastInputSrc = type;
                this.#buttonDetector.send(key, value);
                if (text) this.#game.emit("inputkey", text);
            }
            for (j = 0; j < directionalEvents.length; j++) {
                const { 0: type, 1: key, 2: value } = directionalEvents[j]!;
                if (type) this.lastInputSrc = type;
                this.#directional.sendDir(key, value);
            }
            for (j = 0; j < pointerEvents.length; j++) {
                const { 0: type, 1: key, 2: value } = pointerEvents[j]!;
                if (type) this.lastInputSrc = type;
                this.#directional.sendPtr(key, value);
            }
        }
        // Handle buttons
        const {
            0: pressed,
            1: released,
            2: down,
        } = this.#buttonDetector.result;
        for (i = 0; i < pressed.length; i++) {
            this.#game.emit("buttondown", [pressed[i]!, ,]);
        }
        for (i = 0; i < released.length; i++) {
            this.#game.emit("buttonup", [released[i]!, ,]);
        }
        down.forEach(this.#emitHeld);
        // Handle directional
        this.#buttonDetector.values.forEach(this.#sendBtnValue);
        // TODO: integrate deltas to pointers and clamp to screen
        this.#directional.deltas.forEach(this.#emitDelta);
        this.#directional.moved.forEach(this.#emitMoved);
    }
    stop() {
        while (this.#sources.length) this.#sources.pop()!.stop();
    }
}
