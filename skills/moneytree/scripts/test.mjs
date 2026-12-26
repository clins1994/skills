import { test } from "node:test";
import assert from "node:assert/strict";
import { client } from "./api.ts";
import { run, search, Unverified } from "./workflows.ts";
import { authenticate, vault } from "./vault.ts";
import { spawnSync } from "node:child_process";

const tx = {
  id: 7,
  date: "2026-01-02",
  amount: -800,
  description_guest: "Lunch",
  category_id: 1,
  account_id: 9,
  claim_id: 3,
  expense_type: 0,
};
const range = ["2026-01-01", "2026-01-31", "", ""];
function fixture() {
  let transaction = { ...tx },
    budget = 5000;
  const writes = [],
    output = [];
  const api = {
    getDataSnapshot: async () => ({
      guest: {
        base_currency: "JPY",
        credentials: [
          {
            accounts: [
              {
                id: 9,
                currency: "JPY",
                current_balance: 2000,
                current_balance_in_base: 2000,
              },
              {
                id: 10,
                currency: "USD",
                current_balance: -5,
                current_balance_in_base: -750,
              },
            ],
          },
        ],
      },
    }),
    getCategories: async () => [
      { id: 1, name: "Meals", category_type: "expense" },
      { id: 2, name: "Travel", category_type: "expense" },
      { id: 3, category_type: "income" },
    ],
    getMonthlySpending: async () => [
      {
        start_date: "2026-01-01",
        end_date: "2026-01-31",
        categories: { 1: -800, 2: 10 },
        total: -790,
      },
    ],
    getTransactionPage: async () => ({
      transactions: [{ ...transaction }],
      transactions_details: { transactions_count: 1 },
    }),
    updateTransaction: async (change) => {
      writes.push(change);
      transaction = {
        ...transaction,
        description_guest: change.descriptionGuest,
        category_id: change.categoryId,
      };
    },
    getBudgets: async () =>
      budget ? [{ category_id: 1, amount: budget }] : [],
    putBudget: async (id, value) => {
      writes.push([id, value]);
      budget = value;
    },
    removeBudget: async (id) => {
      writes.push(id);
      budget = null;
    },
  };
  const act = async (action, ...answers) =>
    run(
      api,
      action,
      async () => {
        assert.ok(answers.length);
        return answers.shift();
      },
      (v) => output.push(v),
    );
  return { api, act, writes, output };
}
test("sum signed base balances and fail closed on missing conversion", async () => {
  const { api, act, output } = fixture();
  await act("balances");
  assert.equal(output[0].estimatedNetWorth, 1250);
  const data = await api.getDataSnapshot();
  data.guest.credentials[0].accounts[0].current_balance_in_base = null;
  api.getDataSnapshot = async () => data;
  await act("worth");
  assert.equal(output[1].estimatedNetWorth, "unavailable");
});
test("expense signs and budget progress", async () => {
  const { act, output } = fixture();
  await act("spending", "2026-01", "2026-01");
  await act("budgets", "2026-01");
  assert.deepEqual(
    output[0].categories.map((c) => c.spent),
    [800, null],
  );
  assert.equal(output[1].currentLimits[0].remaining, 4200);
});
test("pagination checks dates, duplicates and completeness", async () => {
  const { api } = fixture();
  api.getTransactionPage = async ({ page }) => ({
    transactions: [{ ...tx, id: page }],
    transactions_details: { transactions_count: 2 },
  });
  assert.equal((await search(api, ...range.slice(0, 2))).length, 2);
  await assert.rejects(search(api, "2026-02-30", "2026-03-01"));
  api.getTransactionPage = async () => ({
    transactions: [tx],
    transactions_details: { transactions_count: 2 },
  });
  await assert.rejects(search(api, ...range.slice(0, 2)));
});
for (const [mode, answer, descriptionGuest, categoryId] of [
  ["category", "2", "Lunch", 2],
  ["description", "Coffee", "Coffee", 1],
  ["description", "", null, 1],
]) {
  test("edit preserves other fields " + mode + answer, async () => {
    const { act, writes, output } = fixture();
    await act("edit", ...range, "7", mode, answer, "APPLY");
    assert.deepEqual(writes, [
      { transaction: tx, descriptionGuest, categoryId },
    ]);
    assert.match(output.at(-1), /Verified/);
  });
}
test("no approval, no write", async () => {
  const { act, writes } = fixture();
  await act("edit", ...range, "7", "both", "Coffee", "2", "yes");
  await act("delete", "1", "");
  assert.deepEqual(writes, []);
});
test("stale transaction stops before submitting", async () => {
  const { api, act, writes } = fixture();
  let n = 0;
  api.getTransactionPage = async () => ({
    transactions: [{ ...tx, amount: ++n }],
    transactions_details: { transactions_count: 1 },
  });
  await assert.rejects(act("edit", ...range, "7", "category", "2", "APPLY"));
  assert.deepEqual(writes, []);
});
test("create/update/delete check state and limits", async () => {
  const { act, writes } = fixture();
  await assert.rejects(act("create", "1"));
  await assert.rejects(act("update", "1", "-2"));
  await assert.rejects(act("create", "3"));
  await act("update", "1", "6000", "APPLY");
  await act("delete", "1", "APPLY");
  await act("create", "1", "2000", "APPLY");
  assert.deepEqual(writes, [[1, 6000], 1, [1, 2000]]);
});
for (const failure of ["timeout", "mismatch"]) {
  test("no replay on " + failure, async () => {
    const { api, act } = fixture();
    let calls = 0;
    api.removeBudget = async () => {
      calls++;
      if (failure === "timeout") throw Error("private");
    };
    await assert.rejects(act("delete", "1", "APPLY"), Unverified);
    assert.equal(calls, 1);
  });
}
test("refresh keeps or rotates the token over a private channel", async (t) => {
  const old = "synthetic-old-value",
    next = "synthetic-new-value";
  let saved = old;
  const store = {
    read: () => saved,
    write: (v) => {
      saved = v;
    },
  };
  let rotate = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(JSON.parse(options.body).refresh_token, old);
    return Response.json({
      access_token: "synthetic-access-value",
      refresh_token: rotate ? next : undefined,
    });
  });
  await authenticate(store);
  assert.equal(saved, old);
  rotate = true;
  await authenticate(store);
  assert.equal(saved, next);
});
test("wire format preserves claim and expense type, redacts errors and refuses replay", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(options);
    return new Response("private", { status: 401 });
  });
  await assert.rejects(
    client("synthetic").updateTransaction({
      transaction: tx,
      categoryId: 2,
      descriptionGuest: "Bus",
    }),
    (e) => !String(e).includes("private"),
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "PUT");
  assert.equal(calls[0].redirect, "error");
  assert.deepEqual(JSON.parse(calls[0].body).transaction, {
    amount: -800,
    date: tx.date,
    claim_id: 3,
    expense_type: 0,
    category_id: 2,
    description_guest: "Bus",
  });
});
test("reject unsafe aliases and never echo invalid arguments", () => {
  assert.throws(() => vault("../outside"));
  const result = spawnSync(
    process.execPath,
    ["scripts/moneytree.ts", "private-value"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stderr + result.stdout, /private-value/);
});

test("filtered edit rechecks only the selected account and day in a busy month", async () => {
  const { api, act, writes, output } = fixture();
  const selected = api.getTransactionPage;
  let reads = 0;
  api.getTransactionPage = async (query) => {
    const { search, startDate, endDate, accountId, page } = query;
    if (search === "Lunch") return selected();
    if (startDate.getTime() !== endDate.getTime()) {
      return {
        transactions: Array.from({ length: 25 }, (_, i) => ({
          ...tx,
          id: (page - 1) * 25 + i + 1,
        })),
        transactions_details: { transactions_count: 2501 },
      };
    }
    assert.equal(accountId, tx.account_id);
    assert.equal(
      startDate.getTime(),
      new Date(tx.date + "T12:00:00").getTime(),
    );
    assert.equal(search, "");
    reads++;
    return selected();
  };
  await act(
    "edit",
    range[0],
    range[1],
    "Lunch",
    "",
    "7",
    "description",
    "Bus",
    "APPLY",
  );
  assert.equal(reads, 2);
  assert.equal(writes.length, 1);
  assert.match(output.at(-1), /Verified/);
});
