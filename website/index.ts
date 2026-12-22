import Nova, { Color, drawDebugText, Screen, Vec2 } from "../src";

const game = new Nova({});
game.start(
    new (class extends Screen {
        onEnter() {
            const r = this.GAME.gfx;
            this.on("afterdraw", () => {
                r.drawRect({
                    pos: new Vec2(100, 100),
                    width: 100,
                    height: 100,
                    color: new Color(255, 0, 0),
                });
                r.drawCircle({
                    pos: new Vec2(350, 150),
                    radius: 50,
                    color: new Color(0, 255, 0),
                });
                drawDebugText(r, {
                    text: Array.from({ length: 127 - 33 }, (_, i) =>
                        String.fromCharCode(i + 33),
                    ).join(""),
                    width: 2,
                    size: 16,
                    pos: new Vec2(10, 10),
                });
            });
        }
    })(game),
);
console.log(game.rr);
