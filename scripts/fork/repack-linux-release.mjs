#!/usr/bin/env node
// Fork release: rebuild an official OpenBot Linux AppImage with this fork's app code.
//
// The official AppImage of the same version supplies Electron, native modules, provider
// runtimes and resources. Only `out/` (from `bun run build`) inside app.asar and the
// hosted updater script are replaced, so the result matches upstream except for fork changes.
//
// Usage: node scripts/fork/repack-linux-release.mjs <version> <arm64|x86_64> <output-directory>
// Needs: out/ built from this checkout, curl, openssl, unsquashfs and mksquashfs (squashfs-tools).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createPackageWithOptions, extractAll } from "@electron/asar";

const [version, arch, outputArg] = process.argv.slice(2);
if (!/^\d+\.\d+\.\d+$/u.test(version ?? "") || !["arm64", "x86_64"].includes(arch) || !outputArg) {
  console.error("Usage: repack-linux-release.mjs <version> <arm64|x86_64> <output-directory>");
  process.exit(2);
}
const upstream = process.env.OPENBOT_UPSTREAM_RELEASES ?? "https://github.com/nightly-labs/openbot/releases";
const repo = resolve(".");
const output = resolve(outputArg);
const asset = `OpenBot-${version}-${arch}.AppImage`;
const feed = arch === "arm64" ? "latest-linux-arm64.yml" : "latest-linux.yml";
const unpack =
  "{**/out/main/agent-database-host.js,**/out/main/voice-transcription-host.js,**/out/main/voice-speech-host.js," +
  "**/out/main/process-launcher-host.js,**/node_modules/effect/**,**/node_modules/@koromix/koffi-*/**," +
  "**/node_modules/@indutny/simple-windows-notifications/**}";

const run = (command, args, options = {}) =>
  execFileSync(command, args, { stdio: ["ignore", "pipe", "inherit"], ...options });
const sha512 = (file) => createHash("sha512").update(readFileSync(file)).digest("base64");
const field = (text, name) => text.match(new RegExp(`^ *${name}: *(.+)$`, "mu"))?.[1]?.trim();
const listFiles = (root, prefix = "") =>
  readdirSync(join(root, prefix), { withFileTypes: true }).flatMap((entry) => {
    const path = join(prefix, entry.name);
    return entry.isDirectory() ? listFiles(root, path) : [path];
  });

if (!existsSync(join(repo, "out/main/index.js"))) throw new Error("Run `bun run build` first: out/ is missing.");
const work = mkdtempSync(join(tmpdir(), "openbot-repack-"));
try {
  // 1. Official AppImage, checked against the official manifest.
  const official = join(work, "official.AppImage");
  const manifest = run("curl", ["-fsSL", `${upstream}/download/v${version}/${feed}`]).toString("utf8");
  if (field(manifest, "version") !== version) throw new Error(`The official ${feed} is not for ${version}.`);
  run("curl", ["-fsSL", "-o", official, `${upstream}/download/v${version}/${asset}`]);
  if (sha512(official) !== field(manifest, "sha512"))
    throw new Error("The official AppImage does not match its manifest.");

  // 2. Split the AppImage runtime from its squashfs (ELF end = section headers end).
  const header = Buffer.alloc(64);
  const fd = openSync(official, "r");
  readSync(fd, header, 0, 64, 0);
  closeSync(fd);
  if (header.readUInt32BE(0) !== 0x7f454c46 || header[4] !== 2)
    throw new Error("The AppImage runtime is not a 64-bit ELF.");
  const offset = Number(header.readBigUInt64LE(0x28)) + header.readUInt16LE(0x3a) * header.readUInt16LE(0x3c);
  const root = join(work, "root");
  run("unsquashfs", ["-q", "-n", "-o", String(offset), "-d", root, official]);
  const desktop = readdirSync(root).find((name) => name.endsWith(".desktop"));
  if (
    !desktop ||
    readFileSync(join(root, desktop), "utf8")
      .match(/^X-AppImage-Version=(.+)$/mu)?.[1]
      ?.trim() !== version
  )
    throw new Error("The official AppImage has another version.");

  // 3. Replace out/ in app.asar with this checkout's build.
  const resources = join(root, "resources");
  const tree = join(work, "tree");
  extractAll(join(resources, "app.asar"), tree);
  const officialFiles = new Set(listFiles(join(tree, "out")));
  rmSync(join(tree, "out"), { recursive: true, force: true });
  cpSync(join(repo, "out"), join(tree, "out"), { recursive: true });
  const ourFiles = new Set(listFiles(join(tree, "out")));
  const missing = [...officialFiles].filter((file) => !ourFiles.has(file) && !/chunks\//u.test(file));
  if (missing.length > 0) throw new Error(`The fork build lacks official files: ${missing.slice(0, 10).join(", ")}`);
  const officialUnpacked = listFiles(join(resources, "app.asar.unpacked")).sort();
  rmSync(join(resources, "app.asar"));
  rmSync(join(resources, "app.asar.unpacked"), { recursive: true, force: true });
  await createPackageWithOptions(tree, join(resources, "app.asar"), { unpack });
  const ourUnpacked = listFiles(join(resources, "app.asar.unpacked")).sort();
  if (JSON.stringify(ourUnpacked) !== JSON.stringify(officialUnpacked))
    throw new Error("The unpacked app files differ from the official release.");

  // 4. Fork hosting scripts (the updater reads the fork releases).
  for (const file of ["openbot-hosted-update"]) {
    cpSync(join(repo, "scripts/hosting", file), join(resources, "hosting", file));
    run("chmod", ["0755", join(resources, "hosting", file)]);
  }

  // 5. New squashfs behind the official runtime.
  const squashfs = join(work, "root.squashfs");
  run("mksquashfs", [
    root,
    squashfs,
    "-comp",
    "zstd",
    "-b",
    "131072",
    "-all-root",
    "-noappend",
    "-no-xattrs",
    "-no-fragments",
    "-quiet",
  ]);
  mkdirSync(output, { recursive: true });
  const appImage = join(output, asset);
  const runtime = Buffer.alloc(offset);
  const source = openSync(official, "r");
  readSync(source, runtime, 0, offset, 0);
  closeSync(source);
  writeFileSync(appImage, Buffer.concat([runtime, readFileSync(squashfs)]), { mode: 0o755 });

  // 6. Update manifest in the electron-builder format that openbot-hosted-update and the app read.
  const digest = sha512(appImage);
  const size = statSync(appImage).size;
  writeFileSync(
    join(output, feed),
    [
      `version: ${version}`,
      "files:",
      `  - url: ${asset}`,
      `    sha512: ${digest}`,
      `    size: ${size}`,
      `path: ${asset}`,
      `sha512: ${digest}`,
      `releaseDate: '${new Date().toISOString()}'`,
      "",
    ].join("\n"),
  );
  const sha256 = createHash("sha256").update(readFileSync(appImage)).digest("hex");
  writeFileSync(join(output, `SHA256SUMS-linux-${arch}.txt`), `${sha256}  ${asset}\n`);
  console.log(`${appImage}\n${join(output, feed)}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
