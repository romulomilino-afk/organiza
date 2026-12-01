/** “O que preciso economizar?” sem IA: compara os dois últimos meses fechados e sugere metas. */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../src/db/schema";
import type { DB } from "../src/db";
import { ensureUserSetup } from "../src/lib/data/user-setup";
import { handleMessage } from "../src/lib/nina";
import { addMonths, todayIn } from "../src/lib/dates";
import { monthLabel } from "../src/lib/months";

delete process.env.ANTHROPIC_API_KEY;
let db: DB;
before(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema }) as unknown as DB;
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
});

test("compara os dois últimos meses e sugere metas", async () => {
  const [u] = await db.insert(schema.users).values({ email: "e@x.com", name: "E", plan: "PREMIUM", onboarded: true, trialEndsAt: null }).returning();
  await ensureUserSetup(db, u.id);
  // os dois meses anteriores ao atual (o teste não depende da data de hoje)
  const m0 = todayIn("America/Sao_Paulo").slice(0, 7) + "-01";
  const A = addMonths(m0, -2).slice(0, 8), B = addMonths(m0, -1).slice(0, 8);
  const ex = (cents: number, cat: string, date: string) => ({ userId: u.id, amountCents: cents, description: cat, categoryKey: cat, method: "PIX" as const, date, status: "PAID" as const });
  await db.insert(schema.income).values([{ userId: u.id, amountCents: 300000, description: "Salário", categoryKey: "salario", date: A + "05" }, { userId: u.id, amountCents: 300000, description: "Salário", categoryKey: "salario", date: B + "05" }]);
  await db.insert(schema.expenses).values([ex(60000, "lazer", A + "10"), ex(40000, "alimentacao", A + "12"), ex(20000, "transporte", A + "15"),
    ex(30000, "lazer", B + "10"), ex(55000, "alimentacao", B + "12"), ex(20000, "transporte", B + "15")]);
  const r = await handleMessage(db, u, "Nina, o que eu preciso economizar nos próximos meses?");
  const c = r.assistant.content;
  assert.ok(c.startsWith(`Comparei ${monthLabel(B.slice(0, 7))} com ${monthLabel(A.slice(0, 7))}: você gastou R$\u00a0150,00 a menos`), c);
  assert.match(c, /Onde você economizou:\n• .*Lazer: −R\$\s300,00/);
  assert.match(c, /Onde subiu:\n• .*Alimentação: \+R\$\s150,00/);
  assert.match(c, /Alimentação: até R\$\s400,00 por mês \(−R\$\s150,00\)/);
  assert.match(c, /Guardar 10% do que entra \(R\$\s300,00\)/);
});

test("data com nome do mês: “dia 20 de janeiro”", async () => {
  const { parseDate } = await import("../src/lib/nina/fallback");
  assert.equal(parseDate("me lembra de pagar o IPVA dia 20 de janeiro", "2026-12-01"), "2027-01-20");
  assert.equal(parseDate("consulta 5 de março de 2027", "2026-12-01"), "2027-03-05");
  assert.equal(parseDate("aniversário 15 de dezembro", "2026-12-01"), "2026-12-15");
  assert.equal(parseDate("dia 20", "2026-12-01"), "2026-12-20");
});
