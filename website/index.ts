import Nova, {
    boxBody,
    Color,
    Degrees,
    drawDebugText,
    physicsPlugin,
    Screen,
    sprite,
    Vec2,
    WHITE,
} from "../src";
import * as crew from "@kaplayjs/crew";

const testText = [
    "!\"#$%&'()*+,-./0123456789:;<=>?@",
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`",
    "abcdefghijklmnopqrstuvwxyz{|}~",
].join("\n");

// Physics demo: bean boxes fall and stack on a static ground; click to
// drop another bean at the mouse. Bodies are centered on the entity, so
// the sprite rides on a child bone offset by half its size.
const game = new Nova({ plugins: [physicsPlugin()] });
game.start(
    new (class extends Screen {
        onEnter() {
            const url = (crew as any).beanData.sprite as string;
            this.assets.load("nova:sprite", "test:bean", "img", url);

            const dropBean = (x: number, y: number, angle = 0) => {
                const bean = this.spawn([boxBody(56, 56)], "game:bean");
                bean.pos = new Vec2(x, y);
                bean.angle = angle as Degrees;
                const pic = bean.add([sprite("test:bean", 56, 56)]);
                pic.pos = new Vec2(-28, -28);
                return bean;
            };

            // Ground + side walls (static bodies, drawn in afterdraw).
            const ground = this.spawn(
                [boxBody(1600, 40, { isStatic: true })],
                "game:ground",
            );
            ground.pos = new Vec2(400, 580);
            for (const x of [-20, 820]) {
                const wall = this.spawn(
                    [boxBody(40, 1200, { isStatic: true })],
                    "game:wall",
                );
                wall.pos = new Vec2(x, 300);
            }

            // A staggered pile to watch settle.
            for (let i = 0; i < 14; i++) {
                dropBean(
                    250 + (i % 5) * 70 + (i % 2) * 18,
                    60 - Math.floor(i / 5) * 80,
                    ((i * 23) % 40) - 20,
                );
            }

            game.input.bindBtn("demo:drop" as any, [["mouse/left"]] as any);
            game.input.bindPos("demo:mouse" as any, ["mouse/pos"] as any);
            this.onF("buttondown", "demo:drop", () => {
                const p = game.input.getPosValue("demo:mouse" as any);
                dropBean(p.x, p.y, Math.random() * 60 - 30);
            });

            const r = this.GAME.gfx;
            let dt = 0;
            this.on("beforeupdate", (d) => (dt = d));
            this.on("afterdraw", () => {
                r.drawRect({
                    pos: new Vec2(0, 560),
                    width: 800,
                    height: 40,
                    color: new Color(90, 60, 40),
                    opacity: 1,
                });
                drawDebugText(r, {
                    text:
                        `physics demo: click to drop a bean\n` +
                        `batches: ${r.lastDrawCalls} fps: ${(1 / dt).toFixed()}\n` +
                        testText,
                    size: 12,
                    width: 1.5,
                    opacity: 1,
                    color: WHITE,
                    pos: new Vec2(10, 10),
                });
            });
        }
    })(game),
);
console.log(game.rr);
