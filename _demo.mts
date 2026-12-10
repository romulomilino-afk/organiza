import { eq } from "drizzle-orm";
import { getDb, schema } from "./src/db";
import { handleMessage } from "./src/lib/nina";
import { setPriceSearcher, lastInlineRun } from "./src/lib/prices";
const db = getDb(); const [mode, id] = [process.argv[2], process.argv[3]];
const me = async () => (await db.select().from(schema.users).where(eq(schema.users.id, id)))[0];
if (mode === "setup") {
  await db.update(schema.users).set({ onboarded: true, plan: "PREMIUM", trialEndsAt: null, cep: "20040-020" }).where(eq(schema.users.id, id));
  await db.insert(schema.income).values({ userId: id, amountCents: 450000, description: "Salário", categoryKey: "salario", date: "2026-12-05" });
  await handleMessage(db, await me(), "Gastei 32 no almoço");
}
if (mode === "search") {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  setPriceSearcher(async () => { await gate; return {
    produto: "o PS5 com 2 controles e um jogo para dois", kit: [], observacao: null, offers: [
      { loja: "Amazon", descricao: "Kit: PS5 Slim + 2º DualSense + It Takes Two", url: "https://www.amazon.com.br/dp/B0CQKLS4RP", itens: [], total: 3899, frete: 0, frete_info: null, parcelamento: "10x de R$ 389,90 sem juros" },
      { loja: "Mercado Livre", descricao: "PS5 Slim + DualSense extra", url: "https://produto.mercadolivre.com.br/MLB-3456789012-ps5", itens: [], total: 3949, frete: 0, frete_info: null, parcelamento: "12x de R$ 329,08" },
      { loja: "Kabum", descricao: "Itens separados", url: "https://www.kabum.com.br/produto/519740", itens: [{ nome: "PS5 Slim", preco: 3499 }, { nome: "DualSense", preco: 399 }, { nome: "It Takes Two", preco: 99 }], total: 3997, frete: 49.9, frete_info: null, parcelamento: "10x sem juros" },
    ] }; });
  await handleMessage(db, await me(), "Pesquisa pra mim um PS5 com 2 controles e um jogo pra dois, com frete");
  console.log("PENDING"); 
  // espera o sinal (arquivo) para terminar
  const fs = await import("fs");
  while (!fs.existsSync("/home/claude/chk/go")) await new Promise((r) => setTimeout(r, 300));
  release(); await lastInlineRun(); console.log("DONE");
}
process.exit(0);
