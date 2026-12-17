/**
 * Orquestrador da Nina: mensagem do usuário → resposta + ações executadas.
 *
 *   limite do plano → salva mensagem → contexto → IA (ou regras) → validação → filtro do plano
 *   → executor (transação, escopo userId) → salva resposta → conta interação
 */
import { benefitsOverview } from "../benefits";
import { and, desc, eq, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { messages, usageCounters, type User } from "@/db/schema";
import { buildContext } from "./context";
import { callNina, chooseModels, llmEnabled, type Turn } from "./llm";
import { fallbackNina, SAVINGS_RE } from "./fallback";
import { savingsAdvice } from "../months";
import { parseNinaOutput, type Action, type Suggestion } from "./actions";
import { executeActions, type Card } from "./executor";
import { ACTION_FEATURE, hasFeature, PLANS, type PlanId } from "../plans";
import { ensureRecurringBills } from "../data/queries";
import { loadCategories } from "../data/user-categories";
import { cardsOverview } from "../cards";
import { currencyInText, isCurrency, withCurrency } from "../money";
import { getRates } from "../fx";
import { monthBudget } from "../budget";
import { activeConversationId } from "../data/user-setup";
import { monthKey, todayIn } from "../dates";
import { AppError } from "../errors";
import { getAccess, type Access } from "../access";
import { log } from "../logger";
import { createPriceSearch, looksLikeInventedPrice, priceTurn, SEARCHING, startPriceSearch, type PriceTurn } from "../prices";

import type { ChatMessage } from "./types";
export type { ChatMessage };

export function toChatMessage(m: typeof messages.$inferSelect): ChatMessage {
  const sg = m.suggestionState === "PENDING" ? (m.suggestion as Suggestion | null) : null;
  return {
    id: m.id, role: m.role, content: m.content, cards: (m.cards as Card[] | null) ?? [],
    suggestion: sg ? { text: sg.text, yes: sg.yes, no: sg.no } : null,
    ...(m.pending ? { pending: true } : {}),
    createdAt: m.createdAt.toISOString(),
  };
}

export async function usageThisMonth(db: DB, user: User, plan: PlanId = user.plan as PlanId) {
  const month = monthKey(todayIn(user.timezone));
  const [row] = await db.select().from(usageCounters).where(and(eq(usageCounters.userId, user.id), eq(usageCounters.month, month))).limit(1);
  const limit = PLANS[plan].monthlyInteractions;
  return { used: row?.interactions ?? 0, limit, month };
}

async function countInteraction(db: DB, userId: string, month: string) {
  await db.insert(usageCounters).values({ userId, month, interactions: 1 })
    .onConflictDoUpdate({ target: [usageCounters.userId, usageCounters.month], set: { interactions: sql`${usageCounters.interactions} + 1` } });
}

/** Remove ações de recursos fora do plano e devolve a nota para o usuário. */
function gateByPlan(plan: PlanId, actions: Action[], trialEnded = false, voucher = false) {
  const allowed: Action[] = [];
  let blocked = false;
  for (const a of actions) {
    if (hasFeature(plan, ACTION_FEATURE[a.type])) allowed.push(a);
    else if (a.type !== "remember") blocked = true;
  }
  const msg = trialEnded
    ? `${voucher ? "Seu período grátis do voucher acabou" : "Seu teste grátis acabou"}, mas seus dados continuam guardados. Para eu continuar cuidando do seu dinheiro, assine o Premium por R$ 19,90/mês (uns R$ 0,66 por dia): toque em “Assinar” aqui embaixo. 💚`
    : "Cuidar do seu dinheiro (salário, gastos, contas, cartões e o “Posso gastar?”) faz parte do plano Premium. Dá para testar 7 dias grátis com tudo liberado: toque em “Testar grátis” aqui embaixo. 💚";
  return { allowed, note: blocked ? msg : "" };
}

export async function handleMessage(db: DB, user: User, text: string, source: "TEXT" | "VOICE" = "TEXT", accessIn?: Access): Promise<{ user: ChatMessage; assistant: ChatMessage; mode: "ai" | "rules" }> {
  // valores na moeda da pessoa em tudo que a Nina responder
  return withCurrency(user.currency, () => handleMessageInner(db, user, text, source, accessIn));
}

async function handleMessageInner(db: DB, user: User, text: string, source: "TEXT" | "VOICE" = "TEXT", accessIn?: Access): Promise<{ user: ChatMessage; assistant: ChatMessage; mode: "ai" | "rules" }> {
  const access = accessIn ?? await getAccess(db, user);
  const plan = access.plan;
  const usage = await usageThisMonth(db, user, plan);
  if (usage.used >= usage.limit) {
    throw new AppError(402, `Você usou as ${usage.limit} interações do plano ${PLANS[plan].name} este mês. ${access.trial && !access.trial.active ? (access.trial.voucher ? "Seu período grátis do voucher acabou: assine" : "Seu teste grátis acabou: assine") : "Assine"} o Premium ou o Família para continuar conversando com a Nina.`, "limit_reached");
  }

  const today = todayIn(user.timezone);
  const conversationId = await activeConversationId(db, user.id);
  const history = await db.select().from(messages)
    .where(and(eq(messages.userId, user.id), eq(messages.conversationId, conversationId)))
    .orderBy(desc(messages.createdAt)).limit(10);
  history.reverse();

  const [userMsg] = await db.insert(messages).values({ conversationId, userId: user.id, role: "USER", source, content: text }).returning();

  // comparação de preços: responde na hora com “pesquisando…” e a pesquisa roda em segundo plano
  const trialEnded = !!access.trial && !access.trial.active;
  const priceCtx = {
    lastAssistant: [...history].reverse().find((m) => m.role === "ASSISTANT")?.content,
    lastUser: [...history].reverse().find((m) => m.role === "USER")?.content,
    financeOk: hasFeature(plan, "financeiro"),
    premiumNote: trialEnded ? "Assine por R$ 19,90/mês: toque em “Assinar” aqui embaixo. 💚" : "Dá para testar 7 dias grátis com tudo liberado: toque em “Testar grátis” aqui embaixo. 💚",
  };
  const answerPrice = async (price: PriceTurn) => {
    const searching = price.kind === "search";
    const [a] = await db.insert(messages).values({
      conversationId, userId: user.id, role: "ASSISTANT", source: "SYSTEM", cards: [], pending: searching,
      content: searching ? `${SEARCHING} Leva uns 30 segundos; pode continuar usando o app que eu te mostro aqui.` : price.reply,
    }).returning();
    if (searching) {
      const row = await createPriceSearch(db, user.id, a.id, { query: price.query, uf: price.uf, finance: hasFeature(plan, "financeiro") });
      await startPriceSearch(db, row.id);
    }
    await countInteraction(db, user.id, usage.month);
    log.info("nina.message", { userId: user.id, mode: "prices", source, actions: searching ? ["price_search"] : [] });
    return { user: toChatMessage(userMsg), assistant: toChatMessage(a), mode: "ai" as const };
  };
  const price = await priceTurn(db, user, text, priceCtx);
  if (price) return answerPrice(price);

  await ensureRecurringBills(db, user.id, today, user.timezone);

  let mode: "ai" | "rules" = "rules";
  let out;
  if (llmEnabled()) {
    let ctxJson: string | null = null;
    const turns: Turn[] = history.map((m) => ({ role: m.role === "USER" ? "user" : "assistant", content: m.content }));
    // tenta o modelo mais indicado; se falhar (limite, instabilidade, resposta inválida), o outro; depois o modo simples
    for (const model of chooseModels(text, source)) {
      try {
        ctxJson ??= JSON.stringify(await buildContext(db, user, access, today, text));
        out = parseNinaOutput(await callNina(turns, ctxJson, text, model));
        mode = "ai";
        break;
      } catch (e) {
        log.error("nina.llm_failed", { userId: user.id, model, error: e as Error });
      }
    }
  }
  if (!out) {
    const lastA = [...history].reverse().find((m) => m.role === "ASSISTANT");
    const lastU = [...history].reverse().find((m) => m.role === "USER");
    const cats = await loadCategories(db, user.id);
    const cards = (await cardsOverview(db, user.id, today)).map((c) => ({ ...c.card, usedCents: c.usedCents }));
    const benefits = (await benefitsOverview(db, user.id, today)).map((b) => ({ name: b.card.name, kind: b.card.kind, balanceCents: b.balanceCents, perDayCents: b.perDayCents, nextCredit: b.nextCredit, monthlyCents: b.card.monthlyCents, creditDay: b.card.creditDay }));
    const rates = currencyInText(text) || /cota[cç][aã]o|convert/i.test(text) ? await getRates(db, today) : null;
    const budget = /\b(posso|consigo|da pra|dá pra|quanto).{0,30}(gastar|comprar)/i.test(text) && hasFeature(plan, "financeiro") ? await monthBudget(db, user.id, today, user.timezone) : null;
    const wantsSavings = SAVINGS_RE.test(text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase());
    const savings = wantsSavings && hasFeature(plan, "financeiro") ? await savingsAdvice(db, user.id, today, (k) => { const c = cats.get(k); return { name: c.name, emoji: c.emoji }; }) : undefined;
    out = parseNinaOutput(fallbackNina(text, today, { lastAssistant: lastA?.content, lastUser: lastU?.content }, { family: !!access.household?.active, categories: cats.list, cards, benefits, budget, financeEnabled: hasFeature(plan, "financeiro"), currency: (isCurrency(user.currency) ? user.currency : "BRL"), rates, savings: wantsSavings ? savings ?? null : undefined }));
  }

  // a IA não pesquisa preços: se ela citou preço de loja, a resposta seria inventada → faz a pesquisa de verdade
  if (mode === "ai" && !out.actions.length && looksLikeInventedPrice(out.reply)) {
    log.warn("nina.invented_price", { userId: user.id });
    const forced = await priceTurn(db, user, text, { ...priceCtx, force: true });
    if (forced) return answerPrice(forced);
  }

  const { allowed, note } = gateByPlan(plan, out.actions, !!access.trial && !access.trial.active, !!access.trial?.voucher);
  const exec = await executeActions(db, access, today, allowed);

  // sugestão: resolve "new:N" para o id real agora, para executar com segurança depois
  let suggestion: Suggestion | null = out.suggestion;
  if (suggestion?.action) {
    const sa = suggestion.action;
    if (!hasFeature(plan, ACTION_FEATURE[sa.type])) suggestion = null;
    else if (sa.type === "set_event_reminder" && sa.ref.startsWith("new:")) {
      const id = exec.createdEventIds[Number(sa.ref.slice(4)) || 0];
      suggestion = id ? { ...suggestion, action: { ...sa, ref: id } } : null;
    }
  }

  // nada do pedido pôde ser feito no plano atual: não diz "combinado", só explica o plano
  const reply = !note ? out.reply : allowed.length ? `${out.reply} ${note}` : note;
  const [assistantMsg] = await db.insert(messages).values({
    conversationId, userId: user.id, role: "ASSISTANT", source: "SYSTEM", content: reply,
    actions: exec.executed, cards: exec.cards, suggestion, suggestionState: suggestion ? "PENDING" : null,
  }).returning();

  await countInteraction(db, user.id, usage.month);
  log.info("nina.message", { userId: user.id, mode, source, actions: exec.executed.map((a) => a.type), invalid: out.invalid, skipped: exec.skipped });

  return { user: toChatMessage(userMsg), assistant: toChatMessage(assistantMsg), mode };
}

/**
 * Resposta a um botão de sugestão. A ação vem do servidor (mensagem salva), nunca do cliente.
 * Sugestão sem ação (ex.: "Quer cadastrar a garantia?") → o cliente envia o "Sim" como nova mensagem.
 */
export async function answerSuggestion(db: DB, user: User, messageId: string, accept: boolean) {
  const [m] = await db.select().from(messages).where(and(eq(messages.id, messageId), eq(messages.userId, user.id), eq(messages.suggestionState, "PENDING"))).limit(1);
  if (!m) throw new AppError(404, "Essa pergunta já foi respondida.", "not_found");
  const sg = m.suggestion as Suggestion;
  await db.update(messages).set({ suggestionState: accept ? "ACCEPTED" : "DECLINED" }).where(eq(messages.id, m.id));

  if (accept && !sg.action) return { followUp: sg.yes, messages: [] as ChatMessage[] };

  const today = todayIn(user.timezone);
  const [u] = await db.insert(messages).values({ conversationId: m.conversationId, userId: user.id, role: "USER", content: accept ? sg.yes : sg.no }).returning();
  let cards: Card[] = [];
  let reply = "Tudo bem! 👍";
  if (accept && sg.action) {
    const exec = await executeActions(db, await getAccess(db, user), today, [sg.action]);
    cards = exec.cards;
    reply = exec.executed.length ? "Combinado! Vou te lembrar. 🔔" : "Não consegui fazer isso agora. Pode me pedir de novo?";
  }
  const [a] = await db.insert(messages).values({ conversationId: m.conversationId, userId: user.id, role: "ASSISTANT", source: "SYSTEM", content: reply, cards }).returning();
  return { followUp: null, messages: [toChatMessage(u), toChatMessage(a)] };
}
