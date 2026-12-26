import { isDeepStrictEqual } from "node:util";
import { mkdirSync, rmdirSync } from "node:fs";
import {
  assertPlainDate,
  daysBetween,
  monthOf,
} from "../.runtime/packages/mcp/dist/domain/dates.js";
import { requestLeave } from "../.runtime/packages/mcp/dist/usecases/leave.js";

const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export async function preview(client, input, now) {
  const { date, action } = input;
  assertPlainDate(date);
  const today = await client.getToday();
  const days = daysBetween(today, date);
  const rows = (await client.getTimesheet(monthOf(date))).filter(
    (d) => d.date === date,
  );
  const before = rows[0];
  if (
    rows.length !== 1 ||
    !before.isWorkday ||
    before.pendingApproval ||
    before.leaveRequestId
  )
    throw Error();
  const requests = await client.listLeaveRequests({ from: date, to: date });
  if (requests.some((r) => r.from <= date && date <= r.to && ["approved", "pending"].includes(r.status)))
    throw Error();
  if (action === "leave") {
    if (
      days < 0 ||
      days > 365 ||
      before.clockIn ||
      before.clockOut ||
      !input.reason.trim()
    )
      throw Error();
    const { plan } = await requestLeave(client, {
      dates: [date],
      leaveType: input.leaveType,
      reason: input.reason,
      time: input.time,
      confirm: false,
    });
    return {
      action,
      before,
      plan,
      ready: plan.status === "ready" && plan.toFile.length === 1,
    };
  }
  const { note, spot, at } = input;
  if (
    !["clockIn", "clockOut"].includes(action) ||
    days > 0 ||
    !note.trim() ||
    !time.test(at) ||
    (days === 0 && at > now) ||
    before[action]
  )
    throw Error();
  const other = action === "clockIn" ? before.clockOut : before.clockIn;
  if (
    other &&
    (!time.test(other) || (action === "clockIn" ? at >= other : at <= other))
  )
    throw Error();
  if (action === "clockOut" && !other) throw Error();
  const spots = (await client.listAttendanceSpots(date)).filter(
    (s) => s.id === spot || s.name === spot,
  );
  if (spots.length !== 1 || spots[0].id !== spot) throw Error();
  return {
    action,
    before,
    spot: spots[0],
    record: { date, [action]: at, note, spot },
    ready: true,
  };
}

// A leftover directory means another process is active or the last outcome is unknown.
export async function execute({
  open,
  input,
  approve,
  lock,
  now,
  clock = Date.now,
}) {
  const initial = await preview(open(false), input, now());
  if (!initial.ready) return "Blocked: " + initial.plan.status;
  const start = clock();
  if ((await approve(initial)) !== true) return "No submission";
  mkdirSync(lock, { mode: 0o700 });
  let uncertain = false;
  try {
    const client = open(true);
    const fresh = await preview(client, input, now());
    if (clock() - start > 120000 || !isDeepStrictEqual(initial, fresh))
      return "Expired or changed. No submission";
    uncertain = true;
    if (fresh.action === "leave") {
      const p = fresh.plan;
      const filed = await client.submitLeaveRequest({
        date: input.date,
        leaveTypeId: p.leaveType.id,
        reason: p.reason,
        fields: p.fields,
        time: p.time,
      });
      if (
        filed.from !== input.date ||
        filed.to !== input.date ||
        filed.leaveTypeId !== p.leaveType.id ||
        !["pending", "approved"].includes(filed.status) ||
        !isDeepStrictEqual(filed.time, p.time)
      )
        throw Error();
      uncertain = false;
      return "Leave request " + filed.status;
    }
    const after = await client.recordAttendance(fresh.record);
    if (after.date !== input.date || after[input.action] !== input.at)
      throw Error();
    uncertain = false;
    return after.pendingApproval
      ? "Recorded, pending approval"
      : "Entry visible. Check approval in Jobcan";
  } finally {
    if (!uncertain) rmdirSync(lock);
  }
}
