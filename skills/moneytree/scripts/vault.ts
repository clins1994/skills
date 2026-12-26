import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { readFileSync, existsSync, mkdirSync, rmdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { refreshAccessToken } from "./api.ts";

function pipe(program: string, args: string[], input = "") {
  return execFileSync(program, args, {
    input,
    stdio: ["pipe", "pipe", "ignore"],
    timeout: 60000,
    encoding: "utf8",
  }).trim();
}
export function vault(alias: string) {
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(alias)) throw Error();
  const key = "clins/moneytree/" + alias + "/refresh-token";
  if (process.platform === "darwin") {
    pipe("/usr/bin/security", ["show-keychain-info"]);
    pipe("/usr/bin/xcrun", ["--find", "swift"]);
    const run = (action: string, input?: string) =>
      pipe(
        "/usr/bin/swift",
        [
          fileURLToPath(new URL("./keychain.swift", import.meta.url)),
          action,
          key,
        ],
        input,
      );
    return {
      read: () => run("read"),
      write: (token: string) => run("write", token),
    };
  }
  if (process.platform !== "linux") throw Error();
  pipe("pass", ["version"]);
  const root =
    process.env.PASSWORD_STORE_DIR || join(homedir(), ".password-store");
  const directories = [
    key.slice(0, key.lastIndexOf("/")),
    "clins/moneytree",
    "clins",
    "",
  ];
  // pass automatically commits inserts when its store uses Git.
  if (directories.some((dir) => existsSync(join(root, dir, ".git"))))
    throw Error();
  const path = directories
    .map((dir) => join(root, dir, ".gpg-id"))
    .find((p) => existsSync(p));
  if (!path) throw Error();
  const ids = readFileSync(path, "utf8")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!ids.length) throw Error();
  const flags = [
    "--batch",
    "--no-auto-check-trustdb",
    "--no-auto-key-retrieve",
    "--no-options",
  ];
  const sample = pipe(
    "gpg",
    [
      ...flags,
      "--armor",
      "--encrypt",
      ...ids.flatMap((id) => ["--recipient", id]),
    ],
    "probe",
  );
  if (
    pipe(
      "gpg",
      [...flags, "--pinentry-mode", "error", "--decrypt"],
      sample + "\n",
    ) !== "probe"
  )
    throw Error();
  return {
    read: () => pipe("pass", ["show", key]),
    write: (token: string) =>
      pipe("pass", ["insert", "-mf", key], token + "\n"),
  };
}
export function lock(alias: string) {
  const dir = join(homedir(), ".cache", "clins-moneytree");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, alias + ".lock");
  mkdirSync(path, { mode: 0o700 });
  return () => rmdirSync(path);
}
export function valid(token: string) {
  if (typeof token !== "string" || !/^\S{16,8192}$/.test(token)) throw Error();
  return token;
}
export async function authenticate(store: ReturnType<typeof vault>) {
  const old = valid(store.read());
  const result = await refreshAccessToken(old);
  if (result.refresh_token !== undefined && result.refresh_token !== old) {
    store.write(valid(result.refresh_token));
    if (store.read() !== result.refresh_token) throw Error();
  }
  return valid(result.access_token);
}
