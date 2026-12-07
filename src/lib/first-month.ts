/**
 * Primeiro uso guiado: com 3 respostas (salário, contas fixas e gastos de hoje) o mês já aparece montado.
 * Usa as mesmas ações da Nina, então tudo fica igual ao que ela faria pela conversa.
 */
import { z } from "zod";
import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { userPreferences, users, type User } from "@/db/schema";
import { getAccess } from "./access";
import { executeActions } from "./nina/executor";
import type { Action } from "./nina/actions";
import { ensureUserSetup } from "./data/user-setup";
import { todayIn } from "./dates";

const money = z.coerce.number().positive().max(10_000_000);
export const firstMonthSchema = z.object({
  name: z.string().trim().min(1).max(80),
  currency: z.enum(["BRL", "USD", "EUR"]).default("BRL"),
  salary: z.object({ amount: money, day: z.coerce.number().int().min(1).max(31) }).nullable().default(null),
  bills: z.array(z.object({ name: z.string().trim().min(1).max(60), amount: money.nullable().default(null), day: z.coerce.number().int().min(1).max(31) })).max(12).default([]),
  spends: z.array(z.object({ description: z.string().trim().min(1).max(60), amount: money, category: z.string().max(40).default("outros") })).max(10).default([]),
});
export type FirstMonthInput = z.input<typeof firstMonthSchema>;

export async function setupFirstMonth(db: DB, user: User, input: FirstMonthInput) {
  const d = firstMonthSchema.parse(input);
  await ensureUserSetup(db, user.id);
  await db.update(users).set({ name: d.name, onboarded: true, currency: d.currency }).where(eq(users.id, user.id));
  await db.update(userPreferences).set({ focus: ["agenda", "tarefas", "dinheiro", "casa", "familia", "tudo"] }).where(eq(userPreferences.userId, user.id));
  const fresh = { ...user, name: d.name, currency: d.currency, onboarded: true };
  const access = await getAccess(db, fresh);
  const today = todayIn(user.timezone);
  const actions: Action[] = [];
  if (d.salary) actions.push({ type: "add_fixed", kind: "income", name: "Salário", amount: d.salary.amount, day: d.salary.day, category: "salario", auto: true } as Action);
  for (const b of d.bills) actions.push({ type: "add_bill", name: b.name, dueDay: b.day, recurring: true, amount: b.amount ?? undefined } as Action);
  for (const s of d.spends) actions.push({ type: "add_transaction", kind: "expense", amount: s.amount, category: s.category, description: s.description, date: today } as Action);
  if (actions.length) await executeActions(db, access, today, actions);
  return { salary: !!d.salary, bills: d.bills.length, spends: d.spends.length };
}
