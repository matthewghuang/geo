import * as esbuild from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";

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
  const shell = await readFile("index.html", "utf8");
  await writeFile("dist/index.html", shell.replaceAll("./dist/", "./"));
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
