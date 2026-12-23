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
                    pos: new Vec2(100, 200),
                    width: 100,
                    height: 100,
                    color: new Color(255, 0, 0),
                });
                r.drawCircle({
                    pos: new Vec2(350, 250),
                    radius: 50,
                    color: new Color(0, 255, 0),
                });
                drawDebugText(r, {
                    text: testText,
                    size: 32,
                    width: 2,
                    pos: new Vec2(10, 10),
                });
            });
        }
    })(game),
);
console.log(game.rr);
