import Nova, {
    Color,
    drawDebugText,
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

const game = new Nova({});
game.start(
    new (class extends Screen {
        onEnter() {
            const url = (crew as any).beanData.sprite as string;
            console.log(url);
            this.assets.load("nova:sprite", "test:bean", "img", url);
            const bean = this.spawn([sprite("test:bean")], "game:bean");
            bean.pos = new Vec2(100, 100);
            const r = this.GAME.gfx;
            let dt = 0;
            this.on("beforeupdate", (d) => (dt = d));
            this.on("afterdraw", () => {
                r.drawRect({
                    pos: new Vec2(200, 100),
                    width: 100,
                    height: 100,
                    color: new Color(255, 0, 0),
                    opacity: 1,
                });
                r.drawCircle({
                    pos: new Vec2(450, 150),
                    radius: 50,
                    color: new Color(0, 255, 0),
                    opacity: 1,
                });
                drawDebugText(r, {
                    text: `batches: ${r.lastDrawCalls}\nfps: ${(1 / dt).toFixed()}`,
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
