import { createInterface } from "node:readline/promises";
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { ready, store, credentials, entry } from "./store.mjs";

const [command, alias, field] = process.argv.slice(2);
const config = join(homedir(), ".config", "jobcan-agent");
const show = (data) =>
  console.log(
    JSON.stringify(data, null, 2).replace(
      /[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,
      "?",
    ),
  );
const now = () =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tokyo",
    hour: "2-digit",
    minute: "2-digit",
  }).format();
console.error = () => {}; // upstream redirect diagnostics
let ui;
async function main() {
  entry(alias, "email");
  if (command === "doctor") {
    ready(alias);
    return "Storage prerequisites present. Credentials unchecked";
  }
  if (command === "save") {
    if (process.stdin.isTTY) throw Error();
    store(alias, field, readFileSync(0, "utf8").replace(/\r?\n$/, ""));
    return "Stored";
  }
  const actions = ["clockIn", "clockOut", "leave"];
  if (
    !["attendance", "balance", "requests", "check", ...actions].includes(
      command,
    )
  )
    throw Error();
  if (command !== "check" && (!process.stdin.isTTY || !process.stdout.isTTY))
    throw Error();
  const { monthRange, monthOf } = await import(
    "../.runtime/packages/mcp/dist/domain/dates.js"
  );
  const { getLeaveBalance } = await import(
    "../.runtime/packages/mcp/dist/usecases/leave.js"
  );
  const { createClients } = await import("./client.mjs");
  const open = createClients(credentials(alias));
  const client = open(false);
  await client.signIn();
  if (command === "check") {
    await client.getTimesheet(monthOf(await client.getToday()));
    return "Attendance readable";
  }
  ui = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (prompt) => (await ui.question(prompt + " ")).trim();
  if (command === "balance") return show(await getLeaveBalance(client));
  if (["attendance", "requests"].includes(command)) {
    const month = await ask("JST month YYYY-MM");
    const range = monthRange(month);
    return show(
      command === "attendance"
        ? await client.getTimesheet(month)
        : (await client.listLeaveRequests(range)).map(
            ({ from, to, unit, status, time }) => ({
              from,
              to,
              unit,
              status,
              time,
            }),
          ),
    );
  }
  const { execute } = await import("./workflow.mjs");
  const input = { action: command, date: await ask("JST date YYYY-MM-DD") };
  if (command === "leave") {
    const types = await client.listLeaveTypes();
    show(types.map(({ id, name, unit }) => ({ id, name, unit })));
    input.leaveType = await ask("Leave type ID");
    const type = types.find((t) => t.id === input.leaveType);
    if (!type) throw Error();
    if (type.unit === "hourly")
      input.time = {
        start: await ask("Start HH:MM"),
        end: await ask("End HH:MM"),
      };
    input.reason = await ask("Reason");
  } else {
    show(await client.listAttendanceSpots(input.date));
    input.spot = await ask("Actual spot ID");
    input.at = await ask("Actual time HH:MM");
    const path = join(config, "preset.md");
    const note =
      existsSync(path) &&
      readFileSync(path, "utf8").match(
        /^- Attendance note[^:\n]*: `([^`\n]+)`/m,
      )?.[1];
    if (note) show({ suggestedNote: note });
    input.note = await ask("Note (enter text explicitly)");
  }
  mkdirSync(config, { recursive: true, mode: 0o700 });
  return execute({
    open,
    input,
    now,
    lock: join(config, alias + ".inflight"),
    approve: async (plan) => {
      show({ alias, ...plan });
      return (
        (await ask(
          "If permitted by your workplace, type SUBMIT to file this exact request once. Enter cancels.",
        )) === "SUBMIT"
      );
    },
  });
}
try {
  const result = await main();
  if (result) console.log(result);
} catch {
  process.exitCode = 1;
  console.log(
    "Blocked or unverified. Check setup, workplace rules and Jobcan directly before any further action. Do not retry automatically.",
  );
} finally {
  ui?.close();
}
