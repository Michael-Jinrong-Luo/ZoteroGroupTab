import AdmZip from "adm-zip";
import { mkdir, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const addonDir = path.join(root, "addon");
const distDir = path.join(root, "dist");
const outFile = path.join(distDir, `grouptab-${pkg.version}.xpi`);

async function collectFiles(dir, base = dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(full, base)));
    } else if (entry.isFile()) {
      files.push({ full, relative: path.relative(base, full).replace(/\\/g, "/") });
    }
  }
  return files;
}

await mkdir(distDir, { recursive: true });
const files = await collectFiles(addonDir);
const required = [
  "manifest.json",
  "bootstrap.js",
  "content/index.js",
  "content/preferences.js",
  "content/preferences.xhtml",
  "content/preferences.css",
];
for (const name of required) {
  if (!files.some((file) => file.relative === name)) {
    throw new Error(`Missing required file in addon/: ${name}. Run "npm run build" first.`);
  }
}

const zip = new AdmZip();
for (const file of files) {
  zip.addLocalFile(file.full, path.posix.dirname(file.relative) === "." ? "" : path.posix.dirname(file.relative));
}
zip.writeZip(outFile);
const info = await stat(outFile);
console.log(`Packed ${path.relative(root, outFile)} (${files.length} files, ${info.size} bytes)`);
