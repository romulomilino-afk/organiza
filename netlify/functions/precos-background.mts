/**
 * Netlify (função em segundo plano, até 15 min): pesquisa de preços da Nina.
 * O chat responde na hora com “Pesquisando…” e chama esta função; quando termina,
 * a mensagem da Nina é trocada pelo resultado. Protegida pelo CRON_SECRET.
 */
import { eq } from "drizzle-orm";
import { getDb } from "../../src/db";
import { priceSearches } from "../../src/db/schema";
import { runPriceSearch } from "../../src/lib/prices";

export default async (req: Request) => {
  const { id } = (await req.json().catch(() => ({}))) as { id?: string };
  if (typeof id !== "string" || !id) return;
  const db = getDb();
  const secret = process.env.CRON_SECRET ?? "";
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    console.log("precos: não autorizado");
    await db.update(priceSearches).set({ error: "função: não autorizada (CRON_SECRET)" }).where(eq(priceSearches.id, id));
    return;
  }
  console.log("precos: início", id);
  await runPriceSearch(db, id);
  console.log("precos: fim", id);
};

// roda em segundo plano (responde 202 na hora e continua até 15 min)
export const config = { background: true };
