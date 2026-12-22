import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const manifest = JSON.parse(await readFile(path.join(root, "addon", "manifest.json"), "utf8"));

if (pkg.version !== manifest.version) {
  throw new Error(
    `Version mismatch: package.json=${pkg.version}, manifest.json=${manifest.version}`,
  );
}

await mkdir(path.join(root, "addon", "content"), { recursive: true });

const common = {
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["firefox115"],
  legalComments: "none",
  sourcemap: false,
  logLevel: "info",
  banner: {
    js: `/* Group Tab ${pkg.version} — built from src/, GPL-3.0-only */`,
  },
};

// 1. Build the Settings pane script first so its text can be embedded into the
// main bundle as a data: URL (the pane must work even if the XPI's auxiliary
// files cannot be read from the jar).
const prefsResult = await build({
  ...common,
  entryPoints: [path.join(root, "src", "preferences", "index.ts")],
  outfile: path.join(root, "addon", "content", "preferences.js"),
  write: false,
});

const paneScript = prefsResult.outputFiles?.[0]?.text ?? "";
if (paneScript) {
  await writeFile(path.join(root, "addon", "content", "preferences.js"), paneScript, "utf8");
}

const paneMarkup = await readFile(
  path.join(root, "addon", "content", "preferences.xhtml"),
  "utf8",
);
const paneStyles = await readFile(
  path.join(root, "addon", "content", "preferences.css"),
  "utf8",
);

const paneAssetsPlugin = {
  name: "pane-assets",
  setup(build) {
    build.onResolve({ filter: /^virtual:pane-assets$/ }, () => ({
      path: "pane-assets",
      namespace: "pane-assets",
    }));
    build.onLoad({ filter: /.*/, namespace: "pane-assets" }, () => ({
      contents: [
        `export const PANE_MARKUP = ${JSON.stringify(paneMarkup)};`,
        `export const PANE_STYLES = ${JSON.stringify(paneStyles)};`,
        `export const PANE_SCRIPT = ${JSON.stringify(paneScript)};`,
      ].join("\n"),
      loader: "js",
    }));
  },
};

// 2. Main plugin bundle.
const result = await build({
  ...common,
  entryPoints: [path.join(root, "src", "index.ts")],
  outfile: path.join(root, "addon", "content", "index.js"),
  plugins: [paneAssetsPlugin],
});

if (result.errors.length || prefsResult.errors.length) {
  process.exitCode = 1;
} else {
  console.log(`Built addon/content/index.js + preferences.js for Group Tab ${pkg.version}`);
}
