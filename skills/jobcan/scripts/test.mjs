import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { FakeClient } from "../.runtime/packages/mcp/dist/client/fake.js";
import {
  Session,
  ATTENDANCE_ORIGIN,
} from "../.runtime/packages/mcp/dist/client/http/session.js";
import { entry } from "./store.mjs";
import { execute, preview } from "./workflow.mjs";

const today = "2026-06-01";
const date = "2026-06-02";
const leave = { date, action: "leave", leaveType: "1", reason: "Test" };
const punch = {
  date: today,
  action: "clockIn",
  at: "08:30",
  note: "Test",
  spot: "1",
};
function fake(day = {}, paid = 2) {
  return new FakeClient({
    today,
    balances: { paid },
    calendar: [{ date, isWorkday: true }],
    timesheet: [
      { date: today, isWorkday: true, ...day },
      { date, isWorkday: true },
    ],
  });
}
function run(t, input, client = fake()) {
  const dir = mkdtempSync(join(tmpdir(), "jobcan-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return {
    open: () => client,
    input,
    approve: async () => true,
    now: () => "17:00",
    lock: join(dir, "lock"),
  };
}
test("leave dry run, changed balance, insufficient balance and explicit approval", async (t) => {
  const c = fake();
  const args = run(t, leave, c);
  await execute({ ...args, approve: () => false });
  await execute({ ...args, open: (w) => (w ? fake({}, 1) : c) });
  await execute({
    ...args,
    open: () => fake({}, 0),
    approve: () => assert.fail(),
  });
  assert.equal(c.writes.length, 0);
  assert.match(await execute(args), /pending/);
  await assert.rejects(execute(args));
  assert.equal(c.writes.length, 1);
});
test("one missing side at a time, exact value and pending verification", async (t) => {
  for (const [c, input] of [
    [fake(), punch],
    [fake({ clockIn: "08:00" }), { ...punch, action: "clockOut", at: "16:30" }],
  ]) {
    assert.match(await execute(run(t, input, c)), /pending/);
    assert.equal(c.writes[0].args[input.action], input.at);
    await assert.rejects(execute(run(t, input, c)));
    assert.equal(c.writes.length, 1);
  }
});
test("unsafe times, conflicting days, unknown spot and missing note", async () => {
  for (const day of [
    { clockIn: "09:00" },
    { pendingApproval: true },
    { isWorkday: false },
    { leaveRequestId: "1" },
    { clockOut: "07:00" },
  ])
    await assert.rejects(preview(fake(day), punch, "17:00"));
  for (const change of [
    { at: "17:01" },
    { at: "7:60" },
    { spot: "2" },
    { note: "" },
    { action: "clockOut" },
    { date },
  ])
    await assert.rejects(preview(fake(), { ...punch, ...change }, "17:00"));
});
test("expired approval and state drift stop before writing", async (t) => {
  const c = fake();
  const args = run(t, punch, c);
  let tick = 0;
  assert.match(
    await execute({ ...args, clock: () => (tick += 120001) }),
    /Expired/,
  );
  const changed = fake({ workedMinutes: 1 });
  assert.match(
    await execute({ ...args, open: (w) => (w ? changed : c) }),
    /changed/,
  );
  assert.equal(c.writes.length + changed.writes.length, 0);
});
test("lost response retains lock and blocks duplicate submission", async (t) => {
  const c = fake();
  let calls = 0;
  c.recordAttendance = async () => {
    calls++;
    throw Error("lost");
  };
  const args = run(t, punch, c);
  await assert.rejects(execute(args));
  assert.ok(existsSync(args.lock));
  await assert.rejects(execute(args));
  assert.equal(calls, 1);
});
test("session blocks mutating GET, POST and cross-origin redirect", async () => {
  let calls = 0;
  const s = new Session({
    delayMs: 0,
    fetch: async () => {
      calls++;
      return Response.redirect("https://example.org/");
    },
  });
  await assert.rejects(
    s.get(ATTENDANCE_ORIGIN + "/employee/holiday/delete/?applied_id=5"),
  );
  await assert.rejects(
    s.postForm(ATTENDANCE_ORIGIN + "/employee/adit/insert/", {}),
  );
  assert.equal(calls, 0);
  await assert.rejects(s.get(ATTENDANCE_ORIGIN + "/employee"));
  assert.equal(calls, 1);
});
test("alias isolation, private display guard and redacted failures", () => {
  assert.equal(entry("mine", "password"), "clins/jobcan/mine/password");
  for (const alias of [undefined, "../", "a/b", "--help", ""])
    assert.throws(() => entry(alias, "email"));
  for (const action of ["attendance", "leave", "clockIn", "save"]) {
    const r = spawnSync(
      process.execPath,
      ["scripts/jobcan.mjs", action, "mine", "invalid"],
      { input: "test-secret", encoding: "utf8", env: { PATH: "" } },
    );
    assert.equal(r.status, 1);
    assert.equal(r.stderr, "");
    assert.doesNotMatch(r.stdout, /test-secret/);
  }
});
test("Linux storage uses private stdin, scopes the key and never echoes secrets", async (t) => {
  if (process.platform !== "linux") return t.skip();
  const { mkdirSync, symlinkSync, writeFileSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "jobcan-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "store");
  mkdirSync(root);
  writeFileSync(join(root, ".gpg-id"), "1234567812345678");
  writeFileSync(join(dir, "gpg"), "#!/bin/sh\necho 'sec:u::::::::::E:'", {
    mode: 0o700,
  });
  writeFileSync(
    join(dir, "pass"),
    `#!/bin/sh
[ "$1" = --version ] && exit 0
[ "$#" = 3 ] && [ "$*" = "insert -m clins/jobcan/mine/password" ] || exit 1
echo called > "$PASSWORD_STORE_DIR/inserted"
read -r value
echo "$value"
echo "$value" >&2
[ "$value" = synthetic ]
`,
    { mode: 0o700 },
  );
  function save(input, expected) {
    const marker = join(root, "inserted");
    rmSync(marker, { force: true });
    const r = spawnSync(
      process.execPath,
      ["scripts/jobcan.mjs", "save", "mine", "password"],
      {
        input,
        encoding: "utf8",
        env: { PATH: dir, PASSWORD_STORE_DIR: root },
      },
    );
    assert.equal(r.status, expected);
    assert.equal(existsSync(marker), expected === 0);
    assert.doesNotMatch(r.stdout + r.stderr, /synthetic/);
  }
  save("synthetic", 0);
  save("synthetic\nmore", 1);
  const nested = join(root, "clins/jobcan");
  mkdirSync(nested, { recursive: true });
  for (const parent of [dir, root, nested, join(nested, "mine")]) {
    const marker = join(parent, ".git");
    if (parent === nested) writeFileSync(marker, "gitdir: elsewhere");
    else mkdirSync(marker, { recursive: true });
    save("synthetic", 1);
    rmSync(marker, { recursive: true });
  }
  symlinkSync(dir, join(nested, "mine/password.gpg"));
  save("synthetic", 1);
  rmSync(join(nested, "mine"), { recursive: true });
  symlinkSync(dir, join(nested, "mine"));
  save("synthetic", 1);
});

test("HTTP clients share one login across previews, punch and read-back", async (t) => {
  const { createClients } = await import("./client.mjs");
  const args = run(t, punch);
  // Compile only the pinned upstream synthetic server and its page builders.
  const dir = join(dirname(args.lock), "fixtures");
  const build = spawnSync(process.execPath, [
    ".runtime/node_modules/typescript/bin/tsc",
    ".runtime/packages/mcp/test/http/fake-server.ts",
    "--target", "ES2022", "--module", "commonjs", "--skipLibCheck",
    "--outDir", dir,
  ], { encoding: "utf8" });
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const { fakeServer, credentials } = await import(join(dir, "fake-server.js"));
  const { attendancePage, leaveFormPage, leaveListPage } = await import(join(dir, "pages.js"));
  const punches = [];
  const server = fakeServer({
    pages: {
      "/employee/attendance": () =>
        attendancePage([{ date: today, clockIn: punches[0]?.time }]),
      "/employee/holiday/new": leaveFormPage(),
      "/employee/holiday/": leaveListPage([]),
    },
    onPunch: (date, time, note, spot) => punches.push({ date, time, note, spot }),
  });
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(today + "T03:00:00Z") });
  t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected network call"));
  const getCredentials = credentials();
  const open = createClients(await getCredentials(), server.fetch);
  await open(false).signIn();
  const reads = () => server.requests.filter((r) => r.path === "/employee/attendance");
  const result = await execute({
    ...args,
    open,
    approve: () => {
      assert.equal(reads().length, 1);
      assert.equal(punches.length, 0);
      return true;
    },
  });
  assert.match(result, /Entry visible/);
  assert.equal(reads().length, 3);
  assert.equal(server.signIns, 1);
  const expired = open(false);
  await expired.session.jar.removeAllCookies();
  await assert.rejects(expired.signIn());
  assert.equal(server.signIns, 1);
  assert.deepEqual(punches, [{ date: today, time: punch.at, note: punch.note, spot: punch.spot }]);
});
