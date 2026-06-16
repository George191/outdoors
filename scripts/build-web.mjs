import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const dist = path.join(root, "dist");

async function ensureDir(target) {
  await mkdir(target, { recursive: true });
}

async function copyIfExists(source, target) {
  await ensureDir(path.dirname(target));
  await cp(source, target, { recursive: true });
}

async function build() {
  await rm(dist, { recursive: true, force: true });
  await ensureDir(dist);

  const indexHtml = await readFile(path.join(root, "index.html"), "utf8");

  await Promise.all([
    writeFile(path.join(dist, "index.html"), indexHtml, "utf8"),
    copyIfExists(path.join(root, "assets"), path.join(dist, "assets")),
    copyIfExists(path.join(root, "src"), path.join(dist, "src")),
    copyIfExists(path.join(root, "manifest.webmanifest"), path.join(dist, "manifest.webmanifest")),
    copyIfExists(path.join(root, "sw.js"), path.join(dist, "sw.js")),
    copyIfExists(
      path.join(root, "node_modules", "three", "build", "three.module.js"),
      path.join(dist, "vendor", "three.module.js")
    )
  ]);

  process.stdout.write(`Built mobile web assets in ${dist}\n`);
}

build().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
