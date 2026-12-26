import { createInterface } from "node:readline/promises";
import { readFileSync } from "node:fs";
import { client } from "./api.ts";
import { authenticate, vault, lock, valid } from "./vault.ts";
import { run, Unverified } from "./workflows.ts";
async function main() {
  const [action, alias = "default", ...extras] = process.argv.slice(2);
  if (
    extras.length ||
    ![
      "doctor",
      "import",
      "check",
      "balances",
      "worth",
      "search",
      "edit",
      "spending",
      "budgets",
      "create",
      "update",
      "delete",
    ].includes(action)
  )
    throw Error();
  const store = vault(alias);
  if (action === "doctor") return console.log("Storage preflight passed");
  const release = lock(alias);
  try {
    if (action === "import") {
      if (process.stdin.isTTY) throw Error();
      const token = valid(readFileSync(0, "utf8").trim());
      store.write(token);
      if (store.read() !== token) throw Error();
      return console.log("Encrypted entry verified");
    }
    if (action !== "check" && (!process.stdin.isTTY || !process.stdout.isTTY))
      throw Error();
    const api = client(await authenticate(store));
    if (action === "check") {
      if (!(await api.getDataSnapshot()).guest.base_currency) throw Error();
      return console.log("Read access verified");
    }
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      historySize: 0,
    });
    try {
      console.log("Moneytree profile:", alias);
      await run(
        api,
        action,
        (q) => rl.question(q),
        (v) =>
          console.log(
            JSON.stringify(v, null, 2).replace(
              /[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,
              "�",
            ),
          ),
      );
    } finally {
      rl.close();
    }
  } finally {
    release();
  }
}
main().catch((e) => {
  console.error(
    e instanceof Unverified
      ? "Change unverified. Check Moneytree directly. Do not retry."
      : "Stopped. Check storage, authorization, profile lock, inputs and current data.",
  );
  process.exitCode = 1;
});
