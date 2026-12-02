/** Primeiros passos com a Nina: salário cadastrado depois do dia de receber e contas com valor sem "R$". */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema";
import type { DB } from "../src/db";
import { ensureUserSetup } from "../src/lib/data/user-setup";
import { handleMessage } from "../src/lib/nina";
import { monthFinance } from "../src/lib/data/queries";
import { dateInMonth, todayIn } from "../src/lib/dates";

delete process.env.ANTHROPIC_API_KEY;
let db: DB;
before(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema }) as unknown as DB;
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
});

test("salário que já caiu este mês entra nas receitas; conta guarda o valor", async () => {
  const [u] = await db.insert(schema.users).values({ email: "p@x.com", name: "P", plan: "PREMIUM", onboarded: true, trialEndsAt: null }).returning();
  await ensureUserSetup(db, u.id);
  const today = todayIn("America/Sao_Paulo");
  const day = Number(today.slice(8)) > 1 ? 1 : 28; // um dia que já passou (ou o próximo, se hoje é dia 1)
  await handleMessage(db, u, `meu salário de 2.500 cai todo dia ${day}`);
  const inc = await db.select().from(schema.income).where(eq(schema.income.userId, u.id));
  if (day === 1) {
    assert.equal(inc.length, 1);
    assert.equal(inc[0].date, dateInMonth(today, 1));
    assert.equal((await monthFinance(db, u.id, today)).incomeCents, 250000);
  }
  const r = await handleMessage(db, u, "aluguel de 800 vence todo dia 25");
  assert.match(r.assistant.content, /Aluguel \(R\$\s800,00\) vence todo dia 25/);
  const [it] = await db.select().from(schema.recurringItems).where(eq(schema.recurringItems.name, "Aluguel"));
  assert.equal(it.amountCents, 80000);
  const r2 = await handleMessage(db, u, "conta de luz de 150 vence todo dia 15");
  assert.match(r2.assistant.content, /\(R\$\s150,00\)/);
});
