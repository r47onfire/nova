import Nova, {
    Color,
    drawDebugText,
    Screen,
    Vec2,
    WHITE
} from "../src";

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
            this.on("beforeupdate", (dt) => {
                r.drawRect({
                    pos: new Vec2(200, 500),
                    width: 100,
                    height: 100,
                    color: new Color(255, 0, 0),
                    opacity: 1,
                });
                r.drawCircle({
                    pos: new Vec2(450, 650),
                    radius: 50,
                    color: new Color(0, 255, 0),
                    opacity: 1,
                });
                drawDebugText(r, {
                    text: `batches: ${r.lastDrawCalls}\nfps: ${(1 / dt).toFixed()}\n${testText}`,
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
