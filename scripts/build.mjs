import * as esbuild from "esbuild";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";

const development = process.argv.includes("--serve");
const assets = async () => {
  await mkdir("dist", { recursive: true });
  if (!development) {
    await Promise.all([
      rm("dist/app.js.map", { force: true }),
      rm("dist/app.css.map", { force: true }),
    ]);
  }
  await cp("vendor/fonts", "dist/vendor/fonts", { recursive: true });
  await cp("src/components/ui/LICENSE", "dist/shadcn-ui-LICENSE.txt");
  const hash = async (file) =>
    createHash("sha256").update(await readFile(file)).digest("hex").slice(0, 10);
  const [cssHash, jsHash] = await Promise.all([
    hash("dist/app.css"),
    hash("dist/app.js"),
  ]);
  const shell = await readFile("index.html", "utf8");
  const html = shell
    .replace("./dist/app.css", `./app.css?v=${cssHash}`)
    .replace("./dist/app.js", `./app.js?v=${jsHash}`)
    .replaceAll("./dist/", "./");
  await writeFile("dist/index.html", html);
};
const options = {
  entryPoints: ["src/main.tsx"],
  bundle: true,
  platform: "browser",
  format: "iife",
  jsx: "automatic",
  target: "es2022",
  outfile: "dist/app.js",
  external: ["*.woff2"],
  define: {
    "process.env.NODE_ENV": JSON.stringify(
      development ? "development" : "production",
    ),
  },
  minify: !development,
  sourcemap: development,
  plugins: [
    {
      name: "tailwind",
      setup(build) {
        build.onLoad({ filter: /styles\.css$/ }, async (args) => {
          const source = await readFile(args.path, "utf8");
          const result = await postcss([tailwindcss()]).process(source, {
            from: args.path,
            map: false,
          });
          return {
            contents: result.css,
            loader: "css",
            resolveDir: dirname(args.path),
            watchFiles: [args.path],
            watchDirs: [resolve("src")],
          };
        });
      },
    },
    {
      name: "offline-assets",
      setup(build) {
        build.onEnd(async (result) => {
          if (!result.errors.length) await assets();
        });
      },
    },
  ],
};
if (development) {
  const context = await esbuild.context(options);
  await context.watch();
  await context.serve({ servedir: ".", host: "127.0.0.1", port: 5173 });
  console.log("eSTA development server: http://127.0.0.1:5173");
  const stop = async () => {
    await context.dispose();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
} else {
  await esbuild.build(options);
}
