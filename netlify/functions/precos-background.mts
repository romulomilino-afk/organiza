/**
 * Netlify (função em segundo plano, até 15 min): pesquisa de preços da Nina.
 * O chat responde na hora com “Pesquisando…” e chama esta função; quando termina,
 * a mensagem da Nina é trocada pelo resultado. Protegida pelo CRON_SECRET.
 */
import { getDb } from "../../src/db";
import { runPriceSearch } from "../../src/lib/prices";

export default async (req: Request) => {
  const secret = process.env.CRON_SECRET ?? "";
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return;
  const { id } = (await req.json().catch(() => ({}))) as { id?: string };
  if (typeof id !== "string" || !id) return;
  await runPriceSearch(getDb(), id);
};
