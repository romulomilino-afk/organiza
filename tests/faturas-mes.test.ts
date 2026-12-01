/**
 * Resumo do mês: as faturas do cartão que vencem no mês aparecem separadas dos gastos lançados,
 * com o nome do cartão e se já foram pagas; compras canceladas não contam.
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../src/db/schema";
import type { DB } from "../src/db";
import { ensureUserSetup } from "../src/lib/data/user-setup";
import { monthFinance } from "../src/lib/data/queries";
import { addPurchase, payInvoice } from "../src/lib/cards";
import { monthBudget } from "../src/lib/budget";
import { handleMessage } from "../src/lib/nina";

let db: DB;
before(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema }) as unknown as DB;
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
});

test("faturas do mês separadas dos gastos lançados", async () => {
  const [u] = await db.insert(schema.users).values({ email: "f@x.com", name: "F", plan: "PREMIUM", onboarded: true, trialEndsAt: null }).returning();
  await ensureUserSetup(db, u.id);
  const [itau] = await db.insert(schema.creditCards).values({ userId: u.id, name: "Itau", closingDay: 30, dueDay: 9 }).returning();
  const [nu] = await db.insert(schema.creditCards).values({ userId: u.id, name: "Nubank", closingDay: 10, dueDay: 19 }).returning();
  await addPurchase(db, u.id, itau, { description: "Tênis", totalCents: 30000, installments: 1, purchaseDate: "2026-11-17", categoryKey: "compras" });
  await addPurchase(db, u.id, nu, { description: "Cinema", totalCents: 8000, installments: 1, purchaseDate: "2026-11-20", categoryKey: "lazer" });
  await db.insert(schema.cardInvoicePayments).values({ userId: u.id, cardId: nu.id, dueDate: "2026-12-19", amountCents: 8000 });
  await db.insert(schema.expenses).values({ userId: u.id, amountCents: 2274, description: "Padaria", categoryKey: "alimentacao", method: "PIX", date: "2026-12-01", status: "PAID" });

  const fin = await monthFinance(db, u.id, "2026-12-01");
  assert.equal(fin.launchedCents, 2274);
  // só a fatura paga (Nubank) conta nos gastos; a do Itaú fica "a pagar"
  assert.equal(fin.cardCents, 8000);
  assert.equal(fin.cardUnpaidCents, 30000);
  assert.equal(fin.expenseCents, 10274);
  assert.equal(fin.byCategory.compras ?? 0, 0);
  assert.equal(fin.byCategory.lazer, 8000);
  // o "Posso gastar?" já separa a fatura que falta pagar
  await db.insert(schema.income).values({ userId: u.id, amountCents: 100000, description: "Salário", categoryKey: "salario", date: "2026-12-01" });
  const b = await monthBudget(db, u.id, "2026-12-01");
  assert.equal(b.cardUnpaidCents, 30000);
  assert.equal(b.marginCents, 100000 - 10274 - 30000 - b.pendingBillsCents - b.fixedToComeCents - b.subscriptionsCents);
  assert.deepEqual(fin.cardInvoices.map((i) => [i.cardName, i.dueDate, i.cents, i.paid]), [["Itau", "2026-12-09", 30000, false], ["Nubank", "2026-12-19", 8000, true]]);
});

test("dizer que o cartão foi pago abate a fatura do saldo", async () => {
  delete process.env.ANTHROPIC_API_KEY;
  const [u] = await db.insert(schema.users).values({ email: "g@x.com", name: "G", plan: "PREMIUM", onboarded: true, trialEndsAt: null }).returning();
  await ensureUserSetup(db, u.id);
  const [itau] = await db.insert(schema.creditCards).values({ userId: u.id, name: "Itau", closingDay: 30, dueDay: 9 }).returning();
  await addPurchase(db, u.id, itau, { description: "Geladeira", totalCents: 50000, installments: 1, purchaseDate: "2026-11-17", categoryKey: "casa" });
  const today = new Date().toISOString().slice(0, 10);
  const before = await monthFinance(db, u.id, "2026-12-05");
  assert.equal(before.expenseCents, 0);
  const r = await handleMessage(db, u, "o cartão foi pago");
  assert.match(r.assistant.content, /Itau/);
  const after = await monthFinance(db, u.id, "2026-12-05");
  assert.equal(after.expenseCents, 50000);
  void today; void payInvoice;
});

test("frases de cartão pago", async () => {
  const [u] = await db.insert(schema.users).values({ email: "h@x.com", name: "H", plan: "PREMIUM", onboarded: true, trialEndsAt: null }).returning();
  await ensureUserSetup(db, u.id);
  const [itau] = await db.insert(schema.creditCards).values({ userId: u.id, name: "Itau", closingDay: 30, dueDay: 9 }).returning();
  const [nu] = await db.insert(schema.creditCards).values({ userId: u.id, name: "Nubank", closingDay: 28, dueDay: 7 }).returning();
  await addPurchase(db, u.id, itau, { description: "A", totalCents: 1000, installments: 1, purchaseDate: "2026-11-17", categoryKey: "casa" });
  await addPurchase(db, u.id, nu, { description: "B", totalCents: 2000, installments: 1, purchaseDate: "2026-11-17", categoryKey: "casa" });
  let r = await handleMessage(db, u, "o cartão foi pago");
  assert.match(r.assistant.content, /De qual cartão/);
  r = await handleMessage(db, u, "o nubank foi pago");
  assert.match(r.assistant.content, /Nubank como paga/);
  r = await handleMessage(db, u, "paguei o itaú");
  assert.match(r.assistant.content, /Itau como paga/);
  const pays = await db.select().from(schema.cardInvoicePayments).where(eq(schema.cardInvoicePayments.userId, u.id));
  assert.equal(pays.length, 2);
});

test("fatura em aberto depois do vencimento: avisa e repete a cada 3 dias", async () => {
  const { computeAlerts } = await import("../src/lib/data/alerts");
  const inv = [{ cardId: "c1", cardName: "Itau", dueDate: "2026-12-09", totalCents: 204024, paid: false, status: "fechada" }] as never;
  const at = (today: string) => computeAlerts({ today, tz: "America/Sao_Paulo", events: [], bills: [], tasks: [], shopping: [], reminders: [], invoices: inv });
  const d10 = at("2026-12-10")[0], d11 = at("2026-12-11")[0], d12 = at("2026-12-12")[0], d14 = at("2026-12-14")[0], d15 = at("2026-12-15")[0];
  assert.match(d10.text, /venceu ontem e ainda está em aberto.*paguei o Itau/);
  assert.notEqual(d10.key, d12.key, "lembra de novo no 3º dia");
  assert.equal(d12.key, d14.key, "não repete todo dia");
  assert.notEqual(d14.key, d15.key, "e de novo no 6º dia");
  assert.equal(d11.key.startsWith("inv:c1:2026-12-09:late"), true);
  assert.match(at("2026-12-09")[0].text, /vence hoje.*Paguei/);
});
