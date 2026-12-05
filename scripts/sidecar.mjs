// Builds Arcbar's Windows taskbar recovery helper (src-tauri/src/bin/
// arcbar-taskbar-recovery.rs) and puts it where Tauri expects a sidecar:
// src-tauri/binaries/arcbar-taskbar-recovery-<target-triple>.exe.
//
// tauri.conf.json lists it in `bundle.externalBin`, so Tauri copies it next
// to arcbar.exe in dev and installs it beside arcbar.exe from the setup —
// exactly where src-tauri/src/taskbar.rs looks for it.
//
// Usage: node scripts/sidecar.mjs [debug|release]   (default: debug)

import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const profile = process.argv[2] === "release" ? "release" : "debug";
const tauriDir = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri");
const name = "arcbar-taskbar-recovery";

const args = ["build", "--manifest-path", join(tauriDir, "Cargo.toml"), "--bin", name];
if (profile === "release") args.push("--release");
execFileSync("cargo", args, { stdio: "inherit" });

const host = /host: (\S+)/.exec(execFileSync("rustc", ["-vV"]).toString())?.[1];
if (!host) throw new Error("Couldn't read the Rust target triple from `rustc -vV`.");

const binaries = join(tauriDir, "binaries");
mkdirSync(binaries, { recursive: true });
copyFileSync(join(tauriDir, "target", profile, `${name}.exe`), join(binaries, `${name}-${host}.exe`));
console.log(`sidecar: ${name}-${host}.exe (${profile})`);
