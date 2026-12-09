/**
 * Comparação de preços pela Nina: “quero um PS5 pra jogar com minha namorada, compara o kit com frete”.
 *
 *   pedido → (pede o CEP uma vez) → mensagem “Pesquisando…” (pendente) → pesquisa em segundo plano
 *   → a mesma mensagem vira o resultado: ofertas por loja, frete, link e se cabe no orçamento do mês.
 *
 * Só no Premium/Família, com limite mensal (PRICE_SEARCH_MONTHLY, padrão 10).
 */
import { and, eq, gte, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { messages, priceSearches, users, type User } from "@/db/schema";
import { monthBudget, simulate } from "./budget";
import { searchPricesWeb, type Offer, type PriceResult, type SearchFn } from "./prices-search";
import { monthStart, todayIn } from "./dates";
import { log } from "./logger";
import type { Card } from "./nina/types";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Pede comparação/pesquisa de preço de um produto (não confunde com “posso comprar?”, dólar ou fatura). */
export function isPriceRequest(text: string): boolean {
  const s = norm(text);
  if (/\b(dolar|euro|cotacao|fatura|saldo|gastei|sobra|sobrou|minha conta|meu cartao)\b/.test(s)) return false;
  if (/\b(lembrete|tarefa|tarefas|agenda|compromisso|conta|contas|gasto|gastos|lista de compras|documento|horario|tempo|dia|data|receita|musica|filme)\b/.test(s)) return /\b(preco|precos|loja|lojas|frete|mais barato)\b/.test(s);
  return /\b(compar\w*|pesquis\w*|busc\w*|procur\w*|cota\w*)\b.{0,80}\b(preco|precos|valor|valores|kit|loja|lojas|frete|oferta|ofertas|barato)\b/.test(s)
    // “pesquisa pra mim um relógio GT Runner 2”, “procura uma air fryer”, “acha pra mim um PS5”
    || /\b(pesquis\w*|procur\w*|busc\w*|ach\w*|encontr\w*)\b( (pra|para) mim)? (um|uma|o|a|uns|umas) \S{3,}/.test(s)
    || /\bcompar\w* (o |a |os |as |um |uma |esse |essa )?(kit|preco|precos|valor)/.test(s)
    || /\b(melhor preco|mais barato|onde (comprar|compro|acho|encontro)|quanto (custa|ta|esta|sai) (um|uma|o|a)\b)/.test(s);
}

export function parseCep(text: string): string | null {
  const m = text.match(/\b(\d{5})-?(\d{3})\b/);
  return m ? `${m[1]}-${m[2]}` : null;
}

/** Estado pelo CEP (faixas dos Correios). A pesquisa recebe só o estado. */
export function ufFromCep(cep: string | null | undefined): string | null {
  if (!cep) return null;
  const n = Number(cep.replace(/\D/g, "").slice(0, 5));
  if (!n) return null;
  const R: [number, number, string][] = [
    [1000, 19999, "SP"], [20000, 28999, "RJ"], [29000, 29999, "ES"], [30000, 39999, "MG"], [40000, 48999, "BA"], [49000, 49999, "SE"],
    [50000, 56999, "PE"], [57000, 57999, "AL"], [58000, 58999, "PB"], [59000, 59999, "RN"], [60000, 63999, "CE"], [64000, 64999, "PI"],
    [65000, 65999, "MA"], [66000, 68899, "PA"], [68900, 68999, "AP"], [69000, 69299, "AM"], [69300, 69399, "RR"], [69400, 69899, "AM"],
    [69900, 69999, "AC"], [70000, 72799, "DF"], [72800, 72999, "GO"], [73000, 73699, "DF"], [73700, 76799, "GO"], [76800, 76999, "RO"],
    [77000, 77999, "TO"], [78000, 78899, "MT"], [79000, 79999, "MS"], [80000, 87999, "PR"], [88000, 89999, "SC"], [90000, 99999, "RS"],
  ];
  return R.find(([a, b]) => n >= a && n <= b)?.[2] ?? null;
}

/**
 * Link de afiliado, quando configurado (variáveis no Netlify):
 *   AFFILIATE_AMAZON_TAG=seutag-20             → acrescenta ?tag= nos links da Amazon
 *   AFFILIATE_ML_PARAMS=matt_tool=...&...       → parâmetros do programa de afiliados do Mercado Livre
 * Sem as variáveis, o link vai como veio.
 */
export function withAffiliate(url: string): string {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^www\./, "");
    const amazon = process.env.AFFILIATE_AMAZON_TAG?.trim();
    const ml = process.env.AFFILIATE_ML_PARAMS?.trim();
    if (amazon && /(^|\.)amazon\.com\.br$/.test(h)) u.searchParams.set("tag", amazon);
    else if (ml && /(^|\.)mercadolivre\.com\.br$/.test(h)) for (const [k, v] of new URLSearchParams(ml)) u.searchParams.set(k, v);
    return u.toString();
  } catch { return url; }
}

/** Preços das lojas são sempre em reais, seja qual for a moeda do app. */
const real = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const cents = (v: number) => Math.round(v * 100);

export const CEP_ASK = "Pra comparar já com o frete, me diz seu CEP";
export const SEARCHING = "Pesquisando os preços nas lojas… 🔎";
const FAILED = "Não consegui pesquisar os preços agora. 😕 Pode me pedir de novo daqui a pouco?";

export function monthlyPriceLimit() {
  const n = Number(process.env.PRICE_SEARCH_MONTHLY);
  return Number.isFinite(n) && n > 0 ? n : 10;
}

/** Pesquisas que contam no limite do mês (as que falharam não contam). */
export async function priceSearchesThisMonth(db: DB, user: User): Promise<number> {
  const from = new Date(`${monthStart(todayIn(user.timezone))}T00:00:00-03:00`);
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(priceSearches)
    .where(and(eq(priceSearches.userId, user.id), gte(priceSearches.createdAt, from), sql`${priceSearches.status} <> 'FAILED'`));
  return r?.n ?? 0;
}

// ─────────────── pesquisa (trocável nos testes) ───────────────
let searcher: SearchFn | null = null;
export function setPriceSearcher(fn: SearchFn | null) { searcher = fn; }
export function priceSearchAvailable() { return !!searcher || !!process.env.ANTHROPIC_API_KEY; }

export type PriceTurn =
  | { kind: "reply"; reply: string }
  | { kind: "search"; query: string; uf: string | null };

/**
 * Decide se a mensagem é da comparação de preços. null = segue o fluxo normal da Nina.
 * financeOk: plano com o financeiro (Premium/Família ou teste).
 */
export async function priceTurn(db: DB, user: User, text: string, ctx: { lastAssistant?: string; lastUser?: string; financeOk: boolean; premiumNote: string; force?: boolean }): Promise<PriceTurn | null> {
  const s = norm(text);
  // logo depois de uma comparação: “me mostra os links”
  if (ctx.lastAssistant?.startsWith("Comparei ") && /\b(link|links|site|sites|onde compro|endereco)\b/.test(s)) {
    return { kind: "reply", reply: "Os links estão nos cartões da comparação aqui em cima: toque em “Ver na loja” em cada loja. 🛒" };
  }
  if (/\b(apag|esquec|remov|tir)\w*\s+(o\s+)?(meu\s+)?cep\b/.test(s)) {
    await db.update(users).set({ cep: null }).where(eq(users.id, user.id));
    user.cep = null;
    return { kind: "reply", reply: "Pronto, apaguei seu CEP. 👍" };
  }
  const cep = parseCep(text);
  const asked = !!ctx.lastAssistant?.startsWith(CEP_ASK);
  const isReq = !!ctx.force || isPriceRequest(text);
  const skipCep = asked && /\b(sem frete|pula|depois|nao (sei|quero|precisa))\b/.test(s);

  if (!isReq && !(asked && (cep || skipCep))) {
    if (cep && /\bcep\b/.test(s)) {
      await db.update(users).set({ cep }).where(eq(users.id, user.id));
      user.cep = cep;
      return { kind: "reply", reply: `Anotei seu CEP (${cep}). Uso só para estimar o frete quando você me pedir para comparar preços. 📦` };
    }
    return null;
  }
  const query = isReq ? text : ctx.lastUser ?? "";
  if (!query.trim()) return null;
  if (!ctx.financeOk) return { kind: "reply", reply: `Comparar preços nas lojas, com frete e vendo se cabe no seu mês, faz parte do plano Premium. ${ctx.premiumNote}` };

  if (cep && cep !== user.cep) {
    await db.update(users).set({ cep }).where(eq(users.id, user.id));
    user.cep = cep;
  }
  if (!user.cep && !skipCep && !/\bsem frete\b/.test(s)) {
    return { kind: "reply", reply: `${CEP_ASK} (ex.: 20040-020). Uso só para estimar o frete. Se preferir, responda “sem frete”. 📦` };
  }
  if (!priceSearchAvailable()) return { kind: "reply", reply: "A pesquisa de preços está fora do ar agora. Tenta de novo daqui a pouco? 🙏" };
  const used = await priceSearchesThisMonth(db, user);
  const limit = monthlyPriceLimit();
  if (used >= limit) return { kind: "reply", reply: `Você já fez as ${limit} comparações de preço deste mês. No dia 1º renova! 🗓️` };
  return { kind: "search", query, uf: skipCep ? null : ufFromCep(user.cep) };
}

/** Cria a pesquisa ligada à mensagem pendente da Nina. */
export async function createPriceSearch(db: DB, userId: string, messageId: string, t: { query: string; uf: string | null; finance: boolean }) {
  const [row] = await db.insert(priceSearches).values({ userId, messageId, query: t.query.slice(0, 1000), uf: t.uf, finance: t.finance }).returning();
  return row;
}

let inlineRun: Promise<void> | null = null;
/** Nos testes: espera a pesquisa disparada sem Netlify terminar. */
export function lastInlineRun() { return inlineRun; }

/**
 * Dispara a pesquisa. No Netlify, numa função em segundo plano (até 15 min, fora do limite de 26 s do chat);
 * fora dele (desenvolvimento, testes), aqui mesmo, sem segurar a resposta.
 */
export async function startPriceSearch(db: DB, searchId: string) {
  const note = (error: string) => db.update(priceSearches).set({ error }).where(eq(priceSearches.id, searchId));
  // endereço do site: URL (Netlify) ou AUTH_URL (configurado no app)
  const base = (process.env.URL || process.env.AUTH_URL || "").replace(/\/$/, "");
  const secret = process.env.CRON_SECRET;
  if (base && secret && !searcher && !/localhost|127\.0\.0\.1/.test(base)) {
    try {
      const r = await fetch(`${base}/.netlify/functions/precos-background`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
        body: JSON.stringify({ id: searchId }), signal: AbortSignal.timeout(8000), redirect: "manual",
      });
      await note(`enviado: HTTP ${r.status}`);
      // função em segundo plano responde 202; outra resposta (ex.: redirecionamento para o login) não rodou nada
      if (r.status === 202) { log.info("prices.dispatched", { status: r.status }); return; }
      log.error("prices.dispatch_failed", { status: r.status });
    } catch (e) {
      await note(`envio falhou: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
      log.error("prices.dispatch_failed", { error: e as Error });
    }
  } else if (!searcher) {
    await note(`rodando aqui: ${!base ? "sem URL" : !secret ? "sem CRON_SECRET" : "local"}`);
  }
  inlineRun = runPriceSearch(db, searchId).catch((e) => log.error("prices.run_failed", { error: e as Error }));
}

/** Executa a pesquisa e troca a mensagem pendente pelo resultado. Idempotente: só roda uma vez por pesquisa. */
export async function runPriceSearch(db: DB, searchId: string) {
  const [row] = await db.update(priceSearches).set({ status: "RUNNING" })
    .where(and(eq(priceSearches.id, searchId), eq(priceSearches.status, "PENDING"))).returning();
  if (!row) return;
  const [user] = await db.select().from(users).where(eq(users.id, row.userId)).limit(1);
  const finish = async (status: "DONE" | "FAILED", content: string, cards: Card[] = [], error?: string) => {
    await db.update(messages).set({ content, cards, pending: false }).where(eq(messages.id, row.messageId));
    await db.update(priceSearches).set({ status, finishedAt: new Date(), ...(error ? { error: error.slice(0, 500) } : {}) }).where(eq(priceSearches.id, row.id));
  };
  try {
    const today = todayIn(user.timezone);
    const result = await (searcher ?? searchPricesWeb)(row.query, { uf: row.uf, today, timezone: user.timezone });
    if (!result.offers.length) {
      await finish("FAILED", "Procurei, mas não achei ofertas confiáveis para isso agora. 😕 Tenta descrever o produto de outro jeito (marca e modelo ajudam).", [], "sem ofertas");
      return;
    }
    const budget = row.finance && user.currency === "BRL" ? await monthBudget(db, user.id, today, user.timezone) : null;
    const out = formatComparison(result, { budget, hasUf: !!row.uf, now: new Date(), timezone: user.timezone });
    await finish("DONE", out.reply, out.cards);
  } catch (e) {
    log.error("prices.search_failed", { userId: row.userId, error: e as Error });
    await finish("FAILED", FAILED, [], String((e as Error)?.message ?? e));
  }
}

/** Pesquisa que ficou pendente demais (função caiu): libera a mensagem. */
export async function expireStalePriceSearch(db: DB, messageId: string, maxAgeMs = 4 * 60_000) {
  const [row] = await db.select().from(priceSearches).where(eq(priceSearches.messageId, messageId)).limit(1);
  if (!row || (row.status !== "PENDING" && row.status !== "RUNNING")) return false;
  // pesquisa já rodando ganha mais tempo (a função em segundo plano vai até 15 min)
  if (Date.now() - row.createdAt.getTime() < (row.status === "RUNNING" ? maxAgeMs * 2 : maxAgeMs)) return false;
  await db.update(messages).set({ content: FAILED, cards: [], pending: false }).where(eq(messages.id, messageId));
  await db.update(priceSearches).set({ status: "FAILED", finishedAt: new Date(), error: `${row.status === "PENDING" ? "não começou" : "demorou demais"} (${row.error ?? "sem envio"})` }).where(eq(priceSearches.id, row.id));
  return true;
}

const withShip = (o: Offer) => o.total + (o.frete ?? 0);

/** Resposta da Nina + um cartão por loja (melhor primeiro) + cartão do orçamento. */
export function formatComparison(r: PriceResult, opts: { budget: Awaited<ReturnType<typeof monthBudget>> | null; hasUf: boolean; now: Date; timezone: string }) {
  const offers = [...r.offers].sort((a, b) => withShip(a) - withShip(b));
  const best = offers[0];
  const hour = opts.now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: opts.timezone });
  const shipTxt = (o: Offer) => o.frete === 0 ? "frete grátis" : o.frete ? `+ ${real(o.frete)} de frete` : "frete a calcular";
  const lojas = new Set(offers.map((o) => o.loja)).size;

  let reply = `Comparei ${lojas} ${lojas === 1 ? "loja" : "lojas"} para ${r.produto}. O melhor agora é na ${best.loja}: ${real(withShip(best))}${best.frete == null ? " + frete" : ""} (${shipTxt(best)}).`;
  if (offers.length > 1) {
    const last = offers[offers.length - 1];
    const diff = withShip(last) - withShip(best);
    if (diff >= 1) reply += ` Você economiza até ${real(diff)} em relação à mais cara.`;
  }
  if (offers.some((o) => o.frete == null)) reply += opts.hasUf ? " Algumas lojas só mostram o frete no site, com o seu CEP." : " Sem o CEP, o frete aparece no site da loja.";
  if (r.observacao) reply += ` ${r.observacao}`;
  reply += ` Preços de hoje, ${hour}: confira na loja antes de pagar.`;

  const cards: Card[] = offers.map((o, i) => ({
    icon: i === 0 ? "🥇" : "🏷️",
    title: `${o.loja} · ${real(withShip(o))}${o.frete == null ? " + frete" : ""}`,
    lines: [
      ...(o.descricao ? [o.descricao] : []),
      ...o.itens.map((it) => `• ${it.nome}: ${real(it.preco)}`),
      `🚚 ${o.frete === 0 ? "Frete grátis" : o.frete ? `Frete: ${real(o.frete)}` : (o.frete_info || "Frete: calcular no site com o CEP")}`,
      ...(o.parcelamento ? [`💳 ${o.parcelamento}`] : []),
      ...(o.listing ? ["🔎 O link abre a busca da loja: procure esse anúncio na lista."] : []),
    ],
    link: { href: withAffiliate(o.url), label: o.listing ? "Ver na busca da loja" : "Ver na loja" },
  }));

  const b = opts.budget;
  if (b?.hasIncome) {
    const total = cents(withShip(best));
    const s = simulate(b, total);
    const lines = [`Sua margem deste mês vai de ${real(s.before / 100)} para ${real(s.after / 100)}.`];
    if (s.verdict === "ok") lines.unshift("✅ Cabe no seu mês, e ainda sobra a folga para imprevistos.");
    else if (s.verdict === "apertado") lines.unshift("🟡 Dá, mas fica apertado este mês.");
    else lines.unshift("🔴 À vista, este mês, eu não recomendo.");
    if (s.suggestion) lines.push(`Em ${s.suggestion}x de ${real(Math.ceil(total / s.suggestion) / 100)} fica tranquilo.`);
    cards.push({ icon: "💚", title: "Cabe no seu mês?", lines });
  }
  return { reply, cards };
}

/** A IA respondeu com preço de loja sem ter pesquisado (inventou): essa resposta não pode ir para a pessoa. */
export function looksLikeInventedPrice(reply: string): boolean {
  const r = norm(reply);
  return /\b(amazon|mercado livre|magalu|magazine luiza|kabum|casas bahia|americanas|shopee|aliexpress|fast shop|carrefour)\b/.test(r) && /r\$\s?\d/.test(r);
}
