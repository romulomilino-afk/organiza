import { and, eq, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { cardPurchases, expenses, messages, recurringItems, reminders } from "@/db/schema";

/** O que a pessoa já organizou com a Nina (para mostrar no fim do teste e na hora de assinar). */
export async function usageSummary(db: DB, userId: string) {
  const one = async (q: Promise<{ n: number; c?: number | null }[]>) => (await q)[0];
  const [gastos, cartao, fixos, lembretes, conversas] = await Promise.all([
    one(db.select({ n: sql<number>`count(*)::int`, c: sql<number>`coalesce(sum(${expenses.amountCents}),0)::int` }).from(expenses)
      .where(and(eq(expenses.userId, userId), eq(expenses.status, "PAID")))),
    one(db.select({ n: sql<number>`count(*)::int`, c: sql<number>`coalesce(sum(${cardPurchases.totalCents}),0)::int` }).from(cardPurchases)
      .where(eq(cardPurchases.userId, userId))),
    one(db.select({ n: sql<number>`count(*)::int` }).from(recurringItems).where(and(eq(recurringItems.userId, userId), eq(recurringItems.active, true)))),
    one(db.select({ n: sql<number>`count(*)::int` }).from(reminders).where(eq(reminders.userId, userId))),
    one(db.select({ n: sql<number>`count(*)::int` }).from(messages).where(and(eq(messages.userId, userId), eq(messages.role, "USER")))),
  ]);
  return {
    spends: gastos.n + cartao.n, spentCents: (gastos.c ?? 0) + (cartao.c ?? 0),
    fixed: fixos.n, reminders: lembretes.n, chats: conversas.n,
  };
}
export type UsageSummary = Awaited<ReturnType<typeof usageSummary>>;

/** Checklist dos primeiros passos do Início: some quando tudo estiver feito. */
export async function starterProgress(db: DB, userId: string) {
  const one = async (q: Promise<{ n: number }[]>) => (await q)[0].n;
  const [income, fixed, spends, cardSpends, asked] = await Promise.all([
    one(db.select({ n: sql<number>`count(*)::int` }).from(recurringItems).where(and(eq(recurringItems.userId, userId), eq(recurringItems.kind, "INCOME"), eq(recurringItems.active, true)))),
    one(db.select({ n: sql<number>`count(*)::int` }).from(recurringItems).where(and(eq(recurringItems.userId, userId), sql`${recurringItems.kind} <> 'INCOME'`, eq(recurringItems.active, true)))),
    one(db.select({ n: sql<number>`count(*)::int` }).from(expenses).where(and(eq(expenses.userId, userId), eq(expenses.status, "PAID")))),
    one(db.select({ n: sql<number>`count(*)::int` }).from(cardPurchases).where(eq(cardPurchases.userId, userId))),
    one(db.select({ n: sql<number>`count(*)::int` }).from(messages).where(and(eq(messages.userId, userId), eq(messages.role, "USER"), sql`${messages.content} ~* '(posso (gastar|comprar)|da pra (gastar|comprar))'`))),
  ]);
  const gastos = spends + cardSpends;
  const steps = [
    { key: "renda", done: income > 0, title: "Conte quanto você recebe", hint: "“meu salário de 2.500 cai todo dia 5”" },
    { key: "contas", done: fixed > 0, title: "Cadastre suas contas fixas", hint: "“aluguel de 800 vence todo dia 10”" },
    { key: "gastos", done: gastos >= 3, title: `Anote 3 gastos (${Math.min(gastos, 3)} de 3)`, hint: "“gastei 30 no almoço”" },
    { key: "posso", done: asked > 0, title: "Pergunte antes de comprar", hint: "“posso gastar 200 num tênis?”" },
  ];
  return { steps, done: steps.filter((s) => s.done).length };
}
