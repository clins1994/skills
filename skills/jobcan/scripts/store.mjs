import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

function pipe(program, args, input) {
  const result = spawnSync(program, args, {
    input,
    encoding: "utf8",
    timeout: 60000,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, PASSWORD_STORE_ENABLE_EXTENSIONS: "false" },
  });
  if (result.status !== 0) throw Error("Storage unavailable");
  return result.stdout;
}

export function entry(alias, field) {
  if (
    typeof alias !== "string" ||
    !/^[a-z][a-z0-9_-]{0,31}$/.test(alias) ||
    !["email", "password"].includes(field)
  )
    throw Error();
  return "clins/jobcan/" + alias + "/" + field;
}

const root =
  process.env.PASSWORD_STORE_DIR || join(homedir(), ".password-store");
function keychain(action, name) {
  return [
    "/usr/bin/swift",
    [fileURLToPath(new URL("keychain.swift", import.meta.url)), action, name],
  ];
}

export function ready(alias) {
  const name = entry(alias, "email");
  if (process.platform === "darwin") return pipe(...keychain("check", name));
  if (
    process.platform !== "linux" ||
    process.env.PASSWORD_STORE_KEY ||
    process.env.PASSWORD_STORE_GPG_OPTS
  )
    throw Error();
  pipe("pass", ["--version"]);
  // Check the nearest recipient file without listing identities or importing keys.
  const file = ["clins/jobcan/" + alias, "clins/jobcan", "clins", ""]
    .map((dir) => join(root, dir, ".gpg-id"))
    .find(existsSync);
  const recipients = readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  if (
    recipients.length !== 1 ||
    !/^(?:0x)?[0-9A-Fa-f]{16,64}$/.test(recipients[0])
  )
    throw Error();
  const keys = pipe("gpg", [
    "--batch",
    "--no-auto-check-trustdb",
    "--with-colons",
    "--list-secret-keys",
    recipients[0],
  ]);
  if (
    !keys
      .split("\n")
      .some((line) => /^sec:/.test(line) && line.split(":")[11]?.includes("E"))
  )
    throw Error();
}

function checkDestination(name) {
  const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
  // pass creates missing directories. Reject links below the store so a
  // nested path cannot redirect the insert outside the checked tree.
  let dir = realpathSync(root);
  for (const part of dirname(name).split("/")) {
    dir = join(dir, part);
    if (stat(dir)?.isSymbolicLink()) throw Error();
  }
  // A worktree can have a .git file instead of a directory.
  for (;;) {
    if (stat(join(dir, ".git"))) throw Error();
    if (dir === dirname(dir)) break;
    dir = dirname(dir);
  }
  if (stat(join(root, name + ".gpg"))) throw Error();
}

export function store(alias, field, input) {
  const name = entry(alias, field);
  ready(alias);
  if (!input || /[\r\n\0]/.test(input)) throw Error();
  if (process.platform === "darwin")
    return pipe(...keychain("add", name), input);
  checkDestination(name);
  pipe("pass", ["insert", "-m", name], input + "\n");
}

export function credentials(alias) {
  ready(alias);
  function read(field) {
    const name = entry(alias, field);
    const data =
      process.platform === "darwin"
        ? pipe(...keychain("get", name))
        : pipe("pass", ["show", name]);
    const value = data.replace(/\r?\n$/, "");
    if (!value || /[\r\n\0]/.test(value)) throw Error();
    return value;
  }
  return { email: read("email"), password: read("password") };
}
