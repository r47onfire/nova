import Nova, { Color, drawDebugText, Screen, Vec2 } from "../src";

const testText = [
    "!\"#$%&'()*+,-./0123456789:;<=>?@",
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`",
    "abcdefghijklmnopqrstuvwxyz{|}~",
].join("\n");

const game = new Nova({});
game.start(
    new (class extends Screen {
        onEnter() {
            const r = this.GAME.gfx;
            this.on("afterdraw", () => {
                r.drawRect({
                    pos: new Vec2(200, 500),
                    width: 100,
                    height: 100,
                    color: new Color(255, 0, 0),
                    opacity: 0.01,
                });
                r.drawCircle({
                    pos: new Vec2(450, 650),
                    radius: 50,
                    color: new Color(0, 255, 0),
                    opacity: 0.01,
                });
                drawDebugText(r, {
                    text: this.constructor.toString(),
                    size: 16,
                    width: 2,
                    opacity: 0.01,
                    pos: new Vec2(10, 10),
                });
            });
        }
    })(game),
);
console.log(game.rr);
