import { build } from "./build-common.js";

await build({
    watch: process.argv.includes("--watch"),
    splitting: true,
    minify: false,
    entrypoints: ["website/index.html"],
    outdir: "./docs",
    naming: {
        entry: "[dir]/[name].[ext]",
        chunk: "[dir]/[hash].[ext]",
        asset: "[dir]/[hash].[ext]",
    },
    plugins: [],
});

console.log("Web Build OK");
