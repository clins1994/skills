import { isDeepStrictEqual } from "node:util";
import type { client } from "./api.ts";
import type { Transaction } from "./types.ts";
type Api = ReturnType<typeof client>;
type Ask = (message: string) => Promise<string>;
type Show = (value: unknown) => void;
export class Unverified extends Error {}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error();
}
function positive(value: number) {
  check(Number.isSafeInteger(value) && value > 0);
  return value;
}
function day(value: string) {
  check(/^\d{4}-\d\d-\d\d$/.test(value));
  const date = new Date(value + "T12:00:00");
  check(
    date.getFullYear() === Number(value.slice(0, 4)) &&
      date.getMonth() + 1 === Number(value.slice(5, 7)) &&
      date.getDate() === Number(value.slice(8)),
  );
  return date;
}
export async function search(
  api: Api,
  start: string,
  end: string,
  search = "",
  accountId?: number,
) {
  const startDate = day(start),
    endDate = day(end);
  check(startDate <= endDate);
  const rows = new Map<number, Transaction>();
  let count;
  for (let page = 1; page <= 100; page++) {
    const result = await api.getTransactionPage({
      startDate,
      endDate,
      page,
      search,
      accountId,
    });
    const n = result.transactions_details.transactions_count;
    check(
      Number.isSafeInteger(n) && n >= 0 && (count === undefined || count === n),
    );
    count = n;
    for (const t of result.transactions) {
      check(
        !rows.has(positive(t.id)) && (!accountId || t.account_id === accountId),
      );
      rows.set(t.id, t);
    }
    if (rows.size === count) return [...rows.values()];
    check(result.transactions.length && rows.size < count);
  }
  throw Error();
}
function one<T>(rows: T[], matches: (r: T) => boolean) {
  const found = rows.filter(matches);
  check(found.length === 1);
  return found[0];
}
async function commit(
  ask: Ask,
  show: Show,
  plan: unknown,
  fresh: () => Promise<boolean>,
  write: () => Promise<unknown>,
  verify: () => Promise<boolean>,
) {
  show(plan);
  if (
    (await ask(
      "Type APPLY to submit this exact change once, or Enter to cancel: ",
    )) !== "APPLY"
  )
    return show("Cancelled");
  check(await fresh());
  try {
    await write();
    check(await verify());
  } catch {
    throw new Unverified();
  }
  show("Verified by a fresh read");
}
export async function run(api: Api, action: string, ask: Ask, show: Show) {
  const { guest } = await api.getDataSnapshot();
  const currency = guest.base_currency;
  check(currency);
  const accounts = guest.credentials.flatMap((c) =>
    c.accounts.map((a) => ({
      id: a.id,
      name: a.nickname || a.institution_account_name,
      type: a.account_type,
      status: a.status,
      sync: c.status,
      lastSuccess: c.last_success,
      balance: a.current_balance,
      currency: a.currency,
      base: a.current_balance_in_base,
    })),
  );
  check(new Set(accounts.map((a) => positive(a.id))).size === accounts.length);
  if (action === "balances" || action === "worth") {
    const complete =
      accounts.length > 0 && accounts.every((a) => Number.isFinite(a.base));
    return show({
      currency,
      accounts: action === "balances" ? accounts : undefined,
      accountCount: accounts.length,
      estimatedNetWorth: complete
        ? accounts.reduce((sum, a) => sum + a.base, 0)
        : "unavailable",
    });
  }
  const categories = (await api.getCategories()).map((c) => ({
    id: positive(c.id),
    name: c.name,
    type: c.category_type,
  }));
  const category = (id: number) => one(categories, (c) => c.id === id);
  const name = (id: number) =>
    categories.find((c) => c.id === id)?.name ?? "unknown";
  if (action === "search" || action === "edit") {
    const start = await ask("From YYYY-MM-DD: "),
      end = await ask("Through YYYY-MM-DD: ");
    const term = await ask("Search text (optional): ");
    const account = await ask("Account ID (optional): ");
    const rows = await search(
      api,
      start,
      end,
      term,
      account ? positive(Number(account)) : undefined,
    );
    const summary = (t: Transaction) => ({
      id: t.id,
      date: t.date,
      amount: t.amount,
      account: t.account_id,
      currency: accounts.find((a) => a.id === t.account_id)?.currency,
      merchant: t.description_pretty || t.description_raw,
      description: t.description_guest,
      categoryId: t.category_id,
      category: name(t.category_id),
    });
    show(rows.map(summary));
    if (action === "search" || !rows.length) return;
    const id = positive(Number(await ask("Transaction ID: ")));
    const t = one(rows, (t) => t.id === id);
    check(
      Number.isFinite(t.amount) &&
        Number.isInteger(t.expense_type) &&
        (t.claim_id === null || Number.isInteger(t.claim_id)) &&
        (t.description_guest === null ||
          typeof t.description_guest === "string"),
    );
    const mode = await ask("Change description, category or both? ");
    check(["description", "category", "both"].includes(mode));
    const descriptionGuest =
      mode === "category"
        ? t.description_guest
        : (await ask("New description (blank clears): ")).trim() || null;
    let categoryId = positive(t.category_id);
    if (mode !== "description") {
      show(categories);
      categoryId = category(Number(await ask("New category ID: "))).id;
    }
    check(
      descriptionGuest !== t.description_guest || categoryId !== t.category_id,
    );
    const updated = {
      ...t,
      category_id: categoryId,
      description_guest: descriptionGuest,
    };
    const read = async () =>
      one(
        await search(api, t.date, t.date, "", positive(t.account_id)),
        (row) => row.id === id,
      );
    return commit(
      ask,
      show,
      { before: summary(t), after: summary(updated) },
      async () => isDeepStrictEqual(await read(), t),
      () =>
        api.updateTransaction({ transaction: t, categoryId, descriptionGuest }),
      async () => {
        const saved = await read();
        return (
          isDeepStrictEqual(summary(saved), summary(updated)) &&
          saved.expense_type === t.expense_type &&
          saved.claim_id === t.claim_id
        );
      },
    );
  }
  if (action === "spending" || action === "budgets") {
    const first = await ask("First month YYYY-MM: ");
    const last =
      action === "budgets" ? first : await ask("Last month YYYY-MM: ");
    const from = day(first + "-01"),
      to = day(last + "-01");
    check(from <= to);
    const end =
      last + "-" + new Date(to.getFullYear(), to.getMonth() + 1, 0).getDate();
    const periods = await api.getMonthlySpending(first + "-01", end);
    const budgets = action === "budgets" ? await api.getBudgets() : [];
    check(periods.length);
    for (const p of periods) {
      check(
        p.categories &&
          typeof p.categories === "object" &&
          !Array.isArray(p.categories),
      );
      const spent = (v: number) => (Number.isFinite(v) && v <= 0 ? -v : null);
      const breakdown = Object.entries(p.categories)
        .map(([id, v]) => ({
          id,
          name: name(Number(id)),
          spent: spent(v),
          signed: v,
        }))
        .sort((a, b) => a.signed - b.signed);
      show({
        currency,
        from: p.start_date,
        to: p.end_date,
        signedTotal: p.total,
        spent: spent(p.total),
        categories: action === "spending" ? breakdown : undefined,
        currentLimits:
          action === "budgets"
            ? budgets.map((b) => {
                const used = spent(p.categories[String(b.category_id)] ?? 0);
                return {
                  category: name(b.category_id),
                  id: b.category_id,
                  limit: b.amount,
                  spent: used,
                  remaining: used === null ? null : b.amount - used,
                };
              })
            : undefined,
      });
    }
    return;
  }
  check(currency === "JPY" && ["create", "update", "delete"].includes(action));
  show(categories.filter((c) => c.type === "expense"));
  const target = category(Number(await ask("Expense category ID: ")));
  check(target.type === "expense");
  const read = async () => {
    const matches = (await api.getBudgets()).filter(
      (b) => b.category_id === target.id,
    );
    check(matches.length <= 1);
    return matches.length ? positive(matches[0].amount) : null;
  };
  const before = await read();
  check((action === "create") === (before === null));
  const after =
    action === "delete"
      ? null
      : positive(Number(await ask("New monthly limit in whole yen: ")));
  check(before !== after);
  return commit(
    ask,
    show,
    { action, target, currency, before, after },
    async () => (await read()) === before,
    () =>
      after === null
        ? api.removeBudget(target.id)
        : api.putBudget(target.id, after),
    async () => (await read()) === after,
  );
}
