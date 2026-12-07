/** Início que converte: teste de 7 dias sem cartão, primeiro uso guiado e checklist do Início. */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema";
import type { DB } from "../src/db";
import { ensureUserSetup } from "../src/lib/data/user-setup";
import { newTrialEnd, planWithTrial, trialInfo } from "../src/lib/plans";
import { trialEligible } from "../src/lib/billing";
import { trialAlerts } from "../src/lib/data/alerts";
import { setupFirstMonth } from "../src/lib/first-month";
import { starterProgress, usageSummary } from "../src/lib/usage";
import { monthFinance } from "../src/lib/data/queries";
import { todayIn } from "../src/lib/dates";
import { handleMessage } from "../src/lib/nina";

delete process.env.ANTHROPIC_API_KEY;
let db: DB;
before(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema }) as unknown as DB;
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
});

test("cadastro ganha 7 dias de Premium sem cartão; depois volta ao Grátis", async () => {
  const now = new Date("2026-12-07T15:00:00Z");
  const end = newTrialEnd(now);
  assert.equal(end.toISOString(), "2026-12-14T15:00:00.000Z");
  assert.equal(planWithTrial("FREE", end, new Date("2026-12-10T12:00:00Z")), "PREMIUM");
  assert.equal(planWithTrial("FREE", end, new Date("2026-12-14T16:00:00Z")), "FREE");
  assert.equal(trialInfo("FREE", end, new Date("2026-12-13T15:00:00Z"))?.daysLeft, 1);
  // quem já teve o teste sem cartão não ganha outro teste com cartão: a assinatura cobra na hora
  const [u] = await db.insert(schema.users).values({ email: "t@x.com", name: "T", plan: "FREE", trialEndsAt: end }).returning();
  assert.equal(await trialEligible(db, u.id), false);
  const [v] = await db.insert(schema.users).values({ email: "v@x.com", name: "V", plan: "FREE" }).returning();
  assert.equal(await trialEligible(db, v.id), true);
});

test("avisos de fim do teste: véspera e quando acaba", () => {
  assert.match(trialAlerts("2026-12-13", "2026-12-14", false, "R$ 19,90")[0].text, /acaba amanhã/);
  assert.equal(trialAlerts("2026-12-12", "2026-12-14", false, "R$ 19,90").length, 0);
  assert.match(trialAlerts("2026-12-14", "2026-12-14", true, "R$ 19,90")[0].text, /acabou/);
  assert.equal(trialAlerts("2026-12-20", "2026-12-14", true, "R$ 19,90").length, 0);
});

test("primeiro uso guiado monta o mês e o checklist acompanha", async () => {
  const [u] = await db.insert(schema.users).values({ email: "g@x.com", name: "", plan: "FREE", trialEndsAt: newTrialEnd() }).returning();
  await ensureUserSetup(db, u.id);
  let p = await starterProgress(db, u.id);
  assert.equal(p.done, 0);
  const today = todayIn("America/Sao_Paulo");
  const r = await setupFirstMonth(db, u, { name: "Camila", salary: { amount: 2500, day: 1 }, bills: [{ name: "Aluguel", amount: 800, day: 28 }, { name: "Conta de luz", amount: null, day: 28 }], spends: [{ description: "Café", amount: 8, category: "alimentacao" }, { description: "Uber", amount: 20, category: "transporte" }] });
  assert.deepEqual(r, { salary: true, bills: 2, spends: 2 });
  const [me] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
  assert.equal(me.name, "Camila"); assert.equal(me.onboarded, true);
  const fin = await monthFinance(db, u.id, today);
  assert.equal(fin.launchedCents, 2800);
  if (Number(today.slice(8)) > 1) assert.equal(fin.incomeCents, 250000); // salário do dia 1 já entrou
  const [alug] = await db.select().from(schema.recurringItems).where(eq(schema.recurringItems.name, "Aluguel"));
  assert.equal(alug.amountCents, 80000);
  p = await starterProgress(db, u.id);
  assert.deepEqual(p.steps.map((s) => s.done), [true, true, false, false]);
  await handleMessage(db, me, "gastei 45 no almoço");
  await handleMessage(db, me, "posso gastar 200 num tênis?");
  p = await starterProgress(db, u.id);
  assert.deepEqual(p.steps.map((s) => s.done), [true, true, true, true]);
  const use = await usageSummary(db, u.id);
  assert.equal(use.spends, 3); assert.equal(use.spentCents, 7300); assert.equal(use.fixed, 3); assert.equal(use.chats, 2);
});
