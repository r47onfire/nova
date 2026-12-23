import bkPlugin from "@r47onfire/backolon/plugin";
import { BuildConfig } from "bun";
import glslPlugin from "bun-plugin-glsl";

export interface BuildOptions extends BuildConfig {
    /** Rebuild in-process when src/website/scripts change. */
    watch?: boolean;
}

export async function build(options: BuildOptions) {
    const { watch, ...config } = options;
    if (watch)
        // Register before building, so a failed build still leaves the
        // watcher armed: Bun has no watchFiles/BuildConfig.watch, so
        // importing every source file as text registers it with Bun's
        // runtime watcher, and `bun --watch` rebuilds on any change.
        for (const dir of ["src", "website", "scripts"])
            for await (const file of new Bun.Glob(dir + "/**/*").scan())
                await import(process.cwd() + "/" + file + "?", {
                    with: { type: "text" },
                }).catch(() => undefined);
    const run = () =>
        Bun.build({
            sourcemap: true,
            target: "browser",
            format: "esm",
            define: { TEST: "false" },
            ...config,
            plugins: [
                glslPlugin({ minify: config.minify }),
                bkPlugin,
                ...(config.plugins ?? []),
            ],
        });
    await run();
}
