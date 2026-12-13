import { existsSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bundlePath = path.join(rootDir, "app", "dist", "bundle.js");

if (!existsSync(bundlePath)) {
  console.log("[studio] Building frontend bundle...");
  execFileSync("npm", ["run", "build"], { cwd: rootDir, stdio: "inherit", shell: process.platform === "win32" });
}

const server = spawn(process.execPath, [path.join(rootDir, "studio.mjs")], {
  cwd: rootDir,
  stdio: "inherit"
});

const url = "http://127.0.0.1:4200";
setTimeout(() => {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  spawn(opener, args, { detached: true, stdio: "ignore" }).unref();
}, 900);

server.on("exit", (code) => process.exit(code ?? 0));
