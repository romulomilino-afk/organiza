/** Avisos do Pix do plano: notificação no celular + recado da Nina no chat, uma vez por etapa. */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { and, eq } from "drizzle-orm";
import * as schema from "../src/db/schema";
import type { DB } from "../src/db";
import { ensureUserSetup } from "../src/lib/data/user-setup";
import { pixAlerts } from "../src/lib/data/alerts";
import { notifyUser } from "../src/lib/notify";

let db: DB;
before(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema }) as unknown as DB;
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
});

const base = { planName: "Premium", valueText: "R$ 19,90", yearly: false };

test("cada etapa do Pix tem seu aviso", () => {
  const due = "2026-12-14";
  const at = (daysLeft: number) => pixAlerts("x", { ...base, dueDate: due, daysLeft });
  assert.match(at(3)[0].text, /^Seu Pix do Premium de R\$ 19,90 vence em 14\/12/);
  assert.equal(at(3)[0].key, at(2)[0].key); // 3 e 2 dias antes: um aviso só
  assert.match(at(1)[0].text, /vence amanhã/);
  assert.match(at(0)[0].text, /vence hoje/);
  assert.match(at(-1)[0].text, /venceu em 14\/12.*até 21\/12/);
  assert.match(at(-5)[0].text, /Últimos dias.*21\/12.*Grátis/);
  assert.deepEqual(at(4), []);
  assert.deepEqual(at(-8), []);
  assert.match(pixAlerts("x", { ...base, yearly: true, dueDate: due, daysLeft: 0 })[0].text, /Pix do Premium \(anual\)/);
});

test("manda o aviso uma vez e a Nina deixa o recado com o botão de pagar", async () => {
  const [u] = await db.insert(schema.users).values({ email: "pix@x.com", name: "P", plan: "PREMIUM", onboarded: true }).returning();
  await ensureUserSetup(db, u.id);
  await db.insert(schema.billingSubscriptions).values({
    userId: u.id, providerSubscriptionId: "sub_pix_1", plan: "PREMIUM", status: "ACTIVE", valueCents: 1990, method: "PIX",
    nextDueDate: "2026-12-14", lastInvoiceUrl: "https://www.asaas.com/i/abc123", currentPeriodEnd: "2026-12-14",
  });
  const noon = new Date("2026-12-11T15:00:00Z"); // 12h em São Paulo, 3 dias antes
  await notifyUser(db, u, noon);
  await notifyUser(db, u, new Date(noon.getTime() + 10 * 60_000)); // próxima rodada: não repete
  const sent = await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, u.id), eq(schema.notifications.kind, "pix")));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].dedupeKey, "pix:soon:2026-12-14");
  const msgs = await db.select().from(schema.messages).where(eq(schema.messages.userId, u.id));
  assert.equal(msgs.length, 1);
  assert.match(msgs[0].content, /^💚 Seu Pix do Premium de R\$\s19,90 vence em 14\/12\. Toque em “Pagar no Pix” e continue com tudo liberado\.$/);
  const card = (msgs[0].cards as { link?: { href: string; label: string } }[])[0];
  assert.deepEqual(card.link, { href: "https://www.asaas.com/i/abc123", label: "Pagar no Pix" });

  // no dia do vencimento, um aviso novo
  await notifyUser(db, u, new Date("2026-12-14T15:00:00Z"));
  const keys = (await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, u.id), eq(schema.notifications.kind, "pix")))).map((n) => n.dedupeKey).sort();
  assert.deepEqual(keys, ["pix:soon:2026-12-14", "pix:today:2026-12-14"]);

  // antes das 9h não avisa
  const early = await db.insert(schema.users).values({ email: "pix2@x.com", name: "Q", plan: "PREMIUM", onboarded: true }).returning();
  await ensureUserSetup(db, early[0].id);
  await db.insert(schema.billingSubscriptions).values({ userId: early[0].id, providerSubscriptionId: "sub_pix_2", plan: "PREMIUM", status: "ACTIVE", valueCents: 1990, method: "PIX", nextDueDate: "2026-12-14", lastInvoiceUrl: "https://www.asaas.com/i/x" });
  await notifyUser(db, early[0], new Date("2026-12-14T10:30:00Z")); // 7h30
  const none = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, early[0].id));
  assert.equal(none.filter((n) => n.kind === "pix").length, 0);
});
