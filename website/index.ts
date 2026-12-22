import Nova, { Screen } from "../src";

const game = new Nova({});
game.start(new Screen(game));
console.log(game.rr);
