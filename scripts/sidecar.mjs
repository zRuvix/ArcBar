// Builds Arcbar's Windows taskbar recovery helper (rust-src/src/bin/
// arcbar-taskbar-recovery.rs) and puts it where Tauri expects a sidecar:
// rust-src/binaries/arcbar-taskbar-recovery-<target-triple>.exe.
//
// tauri.conf.json lists it in `bundle.externalBin`, so Tauri copies it next
// to arcbar.exe in dev and installs it beside arcbar.exe from the setup —
// exactly where the bar's taskbar module looks for it.
//
// Usage: node scripts/sidecar.mjs [debug|release]   (default: debug)

import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const profile = process.argv[2] === "release" ? "release" : "debug";
const tauriDir = join(dirname(fileURLToPath(import.meta.url)), "..", "rust-src");
const name = "arcbar-taskbar-recovery";

const args = ["build", "--manifest-path", join(tauriDir, "Cargo.toml"), "--bin", name];
if (profile === "release") args.push("--release");
// Cargo runs the Tauri build script for the helper too. The file it normally
// copies is the one this build is producing, so omit it for this invocation.
const helperConfig = JSON.parse(process.env.TAURI_CONFIG ?? "{}");
helperConfig.bundle = { ...helperConfig.bundle, externalBin: [] };
execFileSync("cargo", args, {
  stdio: "inherit",
  env: { ...process.env, TAURI_CONFIG: JSON.stringify(helperConfig) },
});

const host = /host: (\S+)/.exec(execFileSync("rustc", ["-vV"]).toString())?.[1];
if (!host) throw new Error("Couldn't read the Rust target triple from `rustc -vV`.");

const binaries = join(tauriDir, "binaries");
mkdirSync(binaries, { recursive: true });
copyFileSync(join(tauriDir, "target", profile, `${name}.exe`), join(binaries, `${name}-${host}.exe`));
console.log(`sidecar: ${name}-${host}.exe (${profile})`);
