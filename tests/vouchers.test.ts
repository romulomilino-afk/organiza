/** Vouchers: libera o Premium por N dias, sem cartão, uma vez por código. */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema";
import type { DB } from "../src/db";
import { getAccess } from "../src/lib/access";
import { newVoucherCode, normalizeVoucher, redeemVoucher } from "../src/lib/vouchers";
import { trialAlerts } from "../src/lib/data/alerts";

let db: DB;
before(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema }) as unknown as DB;
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  await db.insert(schema.vouchers).values([{ code: "FUTE-AB12", days: 90 }, { code: "FUTE-OLD1", days: 90, expiresOn: "2026-01-31" }]);
});
const user = async (email: string, extra: Partial<typeof schema.users.$inferInsert> = {}) =>
  (await db.insert(schema.users).values({ email, name: "T", plan: "FREE", onboarded: true, ...extra }).returning())[0];

test("código normalizado e gerado sem letras confusas", () => {
  assert.equal(normalizeVoucher(" fute-ab12 "), "FUTE-AB12");
  assert.match(newVoucherCode("fute"), /^FUTE-[A-HJ-NP-Z2-9]{4}$/);
});

test("ativa 90 dias de Premium e só uma vez", async () => {
  const now = new Date("2026-12-17T12:00:00Z");
  const u = await user("a@x.com", { trialEndsAt: new Date("2026-12-20T12:00:00Z") }); // ainda no teste de 7 dias
  const r = await redeemVoucher(db, u, "fute-ab12", now);
  assert.equal(r.until.toISOString(), "2027-03-20T12:00:00.000Z"); // soma depois do fim do teste
  const [saved] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
  assert.equal(saved.voucherCode, "FUTE-AB12");
  const acc = await getAccess(db, saved);
  assert.equal(acc.plan, "PREMIUM");
  assert.equal(acc.trial?.voucher, true);
  // o mesmo usuário de novo: não soma
  const again = await redeemVoucher(db, saved, "FUTE-AB12", now);
  assert.equal(again.until.toISOString(), r.until.toISOString());
  // outra pessoa: já foi usado
  await assert.rejects(redeemVoucher(db, await user("b@x.com"), "FUTE-AB12", now), /já foi usado/);
  const [v] = await db.select().from(schema.vouchers).where(eq(schema.vouchers.code, "FUTE-AB12"));
  assert.equal(v.uses, 1);
});

test("erros claros", async () => {
  const now = new Date("2026-12-17T12:00:00Z");
  await assert.rejects(redeemVoucher(db, await user("c@x.com"), "NADA-0000", now), /Não encontrei/);
  await assert.rejects(redeemVoucher(db, await user("d@x.com"), "FUTE-OLD1", now), /venceu/);
  await assert.rejects(redeemVoucher(db, await user("e@x.com", { plan: "PREMIUM" }), "FUTE-OLD1".replace("OLD1", "AB12"), now), /já foi usado|plano pago/);
  assert.match(trialAlerts("2026-03-19", "2026-03-20", false, "R$ 19,90", true)[0].text, /^Seu período grátis do voucher acaba amanhã/);
});
