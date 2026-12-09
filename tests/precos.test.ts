/** Comparação de preços pela Nina: CEP, pesquisa em segundo plano, cartões por loja e orçamento. */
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
import { isPriceRequest, lastInlineRun, looksLikeInventedPrice, setPriceSearcher, ufFromCep, withAffiliate } from "../src/lib/prices";
import { isProductUrl, parsePriceResult, type PriceResult } from "../src/lib/prices-search";

delete process.env.ANTHROPIC_API_KEY;
delete process.env.NETLIFY;
let db: DB;
before(async () => {
  const client = new PGlite();
  db = drizzle(client, { schema }) as unknown as DB;
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
});

async function newUser(email: string, plan: "FREE" | "PREMIUM" = "PREMIUM") {
  const [u] = await db.insert(schema.users).values({ email, name: "T", plan, onboarded: true, trialEndsAt: null }).returning();
  await ensureUserSetup(db, u.id);
  return u;
}

const PS5: PriceResult = {
  produto: "PS5 com 2 controles e um jogo para dois",
  kit: ["PS5 Slim", "DualSense extra", "It Takes Two"],
  observacao: null,
  offers: [
    { loja: "Kabum", descricao: "Itens separados", url: "https://www.kabum.com.br/produto/1", itens: [{ nome: "PS5 Slim", preco: 3499 }, { nome: "DualSense", preco: 399 }, { nome: "It Takes Two", preco: 99 }], total: 3997, frete: 49.9, frete_info: null, parcelamento: "10x sem juros" },
    { loja: "Amazon", descricao: "Kit pronto", url: "https://www.amazon.com.br/dp/B0CXYZ1234", itens: [], total: 3899, frete: 0, frete_info: null, parcelamento: null },
    { loja: "Magalu", descricao: null, url: "https://www.magazineluiza.com.br/p/2", itens: [], total: 3950, frete: null, frete_info: null, parcelamento: null },
  ],
};

test("reconhece pedidos de comparação sem confundir com outras perguntas", () => {
  assert.ok(isPriceRequest("Quero um Ps5 para jogar com minha namorada. compara o kit com dois controles e um jogo para dois? inclui frete"));
  assert.ok(isPriceRequest("compara os preços do iPhone 15"));
  assert.ok(isPriceRequest("onde está mais barato a air fryer mondial?"));
  assert.ok(isPriceRequest("quanto custa um PS5 hoje?"));
  assert.ok(!isPriceRequest("posso comprar um ps5 de 3000?"));
  assert.ok(!isPriceRequest("quanto tá o dólar hoje"));
  assert.ok(!isPriceRequest("gastei 50 no mercado"));
  assert.ok(!isPriceRequest("compara meus gastos de novembro com outubro"));
  assert.ok(isPriceRequest("Nina pesquisa pra mim um relógio GT runner 2 Huawei"));
  assert.ok(isPriceRequest("procura uma air fryer de 5 litros"));
  assert.ok(!isPriceRequest("procura o lembrete do dentista"));
  assert.ok(!isPriceRequest("acha um horário livre na minha agenda"));
  assert.ok(looksLikeInventedPrice("Comparei 3 lojas. O melhor agora é na Amazon (R$ 899,00 com frete grátis)."));
  assert.ok(!looksLikeInventedPrice("Registrei R$ 9,94 de Uber em Transporte."));
});

test("estado pelo CEP e link de afiliado", () => {
  assert.equal(ufFromCep("20040-020"), "RJ");
  assert.equal(ufFromCep("01310-100"), "SP");
  assert.equal(ufFromCep("70040-010"), "DF");
  assert.equal(ufFromCep("90010-000"), "RS");
  assert.equal(withAffiliate("https://www.amazon.com.br/dp/B0X"), "https://www.amazon.com.br/dp/B0X");
  process.env.AFFILIATE_AMAZON_TAG = "organiza-20";
  assert.equal(withAffiliate("https://www.amazon.com.br/dp/B0X?th=1"), "https://www.amazon.com.br/dp/B0X?th=1&tag=organiza-20");
  assert.equal(withAffiliate("https://www.kabum.com.br/produto/1"), "https://www.kabum.com.br/produto/1");
  delete process.env.AFFILIATE_AMAZON_TAG;
});

test("descarta link que não apareceu na busca e oferta inválida", () => {
  const r = parsePriceResult({
    produto: "PS5", ofertas: [
      { loja: "Amazon", url: "https://www.amazon.com.br/dp/1", total: 3800 },
      { loja: "Inventada", url: "https://loja-falsa.com/x", total: 100 },
      { loja: "Sem link", url: "nao-e-link", total: 3700 },
      { loja: "Kabum", url: "https://kabum.com.br/p", total: -5 },
    ],
  }, new Set(["amazon.com.br", "kabum.com.br"]));
  assert.deepEqual(r.offers.map((o) => o.loja), ["Amazon"]);
  // texto longo demais é cortado, não derruba a pesquisa
  const long = parsePriceResult({ produto: "Relógio", observacao: "x".repeat(450), ofertas: [{ loja: "Amazon", url: "https://www.amazon.com.br/dp/B0CXYZ1234", total: 899, descricao: "y".repeat(300) }] });
  assert.equal(long.observacao?.length, 300);
  assert.equal(long.offers.length, 1);
});

test("pede o CEP, pesquisa em segundo plano e mostra lojas, frete e orçamento", async () => {
  const u = await newUser("p@x.com");
  await db.insert(schema.income).values({ userId: u.id, amountCents: 800000, description: "Salário", categoryKey: "salario", date: new Date().toISOString().slice(0, 10) });
  const calls: { query: string; uf: string | null }[] = [];
  setPriceSearcher(async (query, { uf }) => { calls.push({ query, uf }); return PS5; });

  const pedido = "Quero um Ps5 para jogar com minha namorada. compara o kit com dois controles e um jogo para dois? inclui frete";
  const r1 = await handleMessage(db, u, pedido);
  assert.match(r1.assistant.content, /me diz seu CEP/);
  assert.equal(calls.length, 0);

  const r2 = await handleMessage(db, u, "20040-020");
  assert.equal(r2.assistant.pending, true);
  assert.match(r2.assistant.content, /Pesquisando/);
  await lastInlineRun();
  assert.deepEqual(calls, [{ query: pedido, uf: "RJ" }]);
  const [saved] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
  assert.equal(saved.cep, "20040-020");

  const [m] = await db.select().from(schema.messages).where(eq(schema.messages.id, r2.assistant.id));
  assert.equal(m.pending, false);
  assert.match(m.content, /^Comparei 3 lojas para PS5 com 2 controles e um jogo para dois\. O melhor agora é na Amazon: R\$\s3\.899,00 \(frete grátis\)\./);
  assert.match(m.content, /economiza até R\$\s147,90/);
  assert.match(m.content, /Algumas lojas só mostram o frete no site/);
  const cards = m.cards as { icon: string; title: string; lines: string[]; link?: { href: string } }[];
  assert.deepEqual(cards.slice(0, 3).map((c) => c.title), ["Amazon · R$ 3.899,00", "Magalu · R$ 3.950,00 + frete", "Kabum · R$ 4.046,90"]);
  assert.equal(cards[0].icon, "🥇");
  assert.equal(cards[0].link?.href, "https://www.amazon.com.br/dp/B0CXYZ1234");
  assert.ok(cards[2].lines.includes("• DualSense: R$ 399,00"));
  assert.ok(cards[2].lines.includes("🚚 Frete: R$ 49,90"));
  assert.equal(cards[3].title, "Cabe no seu mês?");
  assert.match(cards[3].lines[0], /^✅/);

  // “me mostra os links” logo depois da comparação
  const rl = await handleMessage(db, u, "Me mostra os links das lojas");
  assert.match(rl.assistant.content, /Ver na loja/);

  // CEP já guardado: a próxima pesquisa vai direto
  const r3 = await handleMessage(db, u, "compara o preço da air fryer mondial");
  assert.equal(r3.assistant.pending, true);
  await lastInlineRun();
  assert.equal(calls.length, 2);
  setPriceSearcher(null);
});

test("limite do mês, plano grátis, falha e apagar o CEP", async () => {
  const u = await newUser("l@x.com");
  process.env.PRICE_SEARCH_MONTHLY = "1";
  let fail = true;
  setPriceSearcher(async () => { if (fail) throw new Error("fora do ar"); return PS5; });

  const r1 = await handleMessage(db, u, "compara o preço do PS5 sem frete");
  assert.equal(r1.assistant.pending, true);
  await lastInlineRun();
  const [m1] = await db.select().from(schema.messages).where(eq(schema.messages.id, r1.assistant.id));
  assert.match(m1.content, /Não consegui pesquisar/);
  assert.equal(m1.pending, false);

  // a que falhou não conta no limite
  fail = false;
  const r2 = await handleMessage(db, u, "compara o preço do PS5 sem frete");
  assert.equal(r2.assistant.pending, true);
  await lastInlineRun();
  const r3 = await handleMessage(db, u, "compara o preço do Xbox sem frete");
  assert.match(r3.assistant.content, /já fez as 1 comparações de preço deste mês/);
  delete process.env.PRICE_SEARCH_MONTHLY;

  const g = await newUser("g@x.com", "FREE");
  const rg = await handleMessage(db, g, "compara o preço do PS5");
  assert.match(rg.assistant.content, /plano Premium/);
  assert.ok(!rg.assistant.pending);

  await handleMessage(db, u, "meu cep é 01310-100");
  let [s] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
  assert.equal(s.cep, "01310-100");
  const ra = await handleMessage(db, u, "apaga meu CEP");
  assert.match(ra.assistant.content, /apaguei seu CEP/);
  [s] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
  assert.equal(s.cep, null);
  setPriceSearcher(null);
});

test("link de produto x link de busca/categoria", () => {
  for (const u of [
    "https://lista.mercadolivre.com.br/playstation-ps5",
    "https://www.magazineluiza.com.br/busca/playstation+5/",
    "https://www.kabum.com.br/gamer/playstation/consoles-playstation/playstation-5",
    "https://www.amazon.com.br/s?k=ps5",
  ]) assert.equal(isProductUrl(u), false, u);
  for (const u of [
    "https://produto.mercadolivre.com.br/MLB-3456789012-console-ps5-slim-_JM",
    "https://www.mercadolivre.com.br/console-playstation-5-slim/p/MLB27172677",
    "https://www.amazon.com.br/PlayStation-Console-Slim/dp/B0CQKLS4RP",
    "https://www.magazineluiza.com.br/console-playstation-5-slim/p/238955600/ga/gps5/",
    "https://www.kabum.com.br/produto/519740/console-sony-playstation-5-slim",
    "https://www.casasbahia.com.br/console-playstation-5-slim/p/55065463",
  ]) assert.equal(isProductUrl(u), true, u);
  const r = parsePriceResult({ produto: "PS5", ofertas: [{ loja: "ML", url: "https://lista.mercadolivre.com.br/ps5", total: 3998 }] });
  assert.equal(r.offers[0].listing, true);
});
