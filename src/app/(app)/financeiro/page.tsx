import Link from "next/link";
import { getDb } from "@/db";
import { and, eq } from "drizzle-orm";
import { creditCards } from "@/db/schema";
import { requirePageAccess } from "@/lib/session";
import { MESES, relDay, todayIn, fmtShort } from "@/lib/dates";
import { brl, METHOD_LABEL } from "@/lib/money";
import { loadCategories } from "@/lib/data/user-categories";
import { addCategoryForm, deleteCategory } from "@/actions/categories";
import { payInvoiceAction } from "@/actions/cards";
import { unpaidInvoicesDue } from "@/lib/cards";
import { FinanceTabs } from "@/components/FinanceTabs";
import { ReserveForm } from "@/components/ReserveForm";
import { monthLabel, pendingClosing, reserveBalance, reserveHistory } from "@/lib/months";
import { decideClosingAction } from "@/actions/months";
import { convert, getRates, rate } from "@/lib/fx";
import { CURRENCIES, isCurrency, type Currency } from "@/lib/money";
import { fmtBR } from "@/lib/dates";
import { explainSimulation, monthBudget, simulate } from "@/lib/budget";
import { healthFor } from "@/lib/health";
import { HealthBar } from "@/components/HealthBar";
import { addDays } from "@/lib/dates";
import { hasFeature, PLANS, type PlanId } from "@/lib/plans";
import { activeSubscriptions, ensureRecurringBills, fixedItems, householdFinance, monthFinance, pendingBills } from "@/lib/data/queries";
import { addFixed, cancelFixed } from "@/actions/fixed";
import { deleteExpense, deleteIncome, payBill } from "@/actions/items";
import { Empty, PageHeader, SmallButton, XButton } from "@/components/ui";

export default async function FinanceiroPage({ searchParams }: { searchParams: Promise<{ valor?: string; parcelas?: string; cv?: string; de?: string; para?: string; bemvindo?: string }> }) {
  const sp = await searchParams;
  const { user, access } = await requirePageAccess();
  if (!hasFeature(access.plan, "financeiro")) {
    return (
      <>
        <PageHeader title="Dinheiro" subtitle="Receitas, despesas e contas" />
        <div className="card flex flex-col gap-3">
          <p className="text-[17px]">Registre seus gastos só falando: “Gastei 45 reais no almoço”.</p>
{access.trial && !access.trial.active && <p className="font-semibold">Seu teste grátis acabou, mas seus dados continuam guardados. Assine para voltar a ver tudo.</p>}
          <p className="text-ink-2">O financeiro faz parte do plano Premium ({brl(PLANS.PREMIUM.priceCents, "BRL")}/mês), junto com memória, áudio e lembretes inteligentes.</p>
          <Link href="/planos" className="btn w-fit">Ver planos</Link>
        </div>
      </>
    );
  }
  const db = getDb();
  const today = todayIn(user.timezone);
  await ensureRecurringBills(db, user.id, today, user.timezone);
  const [fin, bills, subs, fam, fixos, ucats] = await Promise.all([monthFinance(db, user.id, today), pendingBills(db, access), activeSubscriptions(db, user.id), householdFinance(db, access, today), fixedItems(db, user.id), loadCategories(db, user.id)]);
  const faturas = await unpaidInvoicesDue(db, user.id, today, addDays(today, 30));
  const budget = await monthBudget(db, user.id, today, user.timezone);
  const [closing, reserve, reserveLog] = await Promise.all([pendingClosing(db, user.id, today), reserveBalance(db, user.id), reserveHistory(db, user.id, 6)]);
  const health = await healthFor(db, user.id, today, budget, reserve);
  const myCur: Currency = isCurrency(user.currency) ? user.currency : "BRL";
  const sym = CURRENCIES[myCur].symbol;
  // conversor de moedas
  const fx = await getRates(db, today);
  const cvValor = sp.cv ? Number(String(sp.cv).replace(/\./g, "").replace(",", ".")) : NaN;
  const cvDe: Currency = isCurrency(sp.de) ? sp.de : myCur === "BRL" ? "USD" : "BRL";
  const cvPara: Currency = isCurrency(sp.para) ? sp.para : myCur;
  const cvOut = fx && cvValor > 0 && cvValor < 1e9 ? convert(Math.round(cvValor * 100), cvDe, cvPara, fx) : null;
  const simValor = sp.valor ? Number(String(sp.valor).replace(/\./g, "").replace(",", ".")) : NaN;
  const simN = Math.min(48, Math.max(1, Number(sp.parcelas ?? 1) || 1));
  const sim = simValor > 0 && simValor < 10_000_000 ? { text: explainSimulation(budget, Math.round(simValor * 100), simN), r: simulate(budget, Math.round(simValor * 100), simN) } : null;
  const category = (k: string | null | undefined) => ucats.get(k);
  const myCats = ucats.list.filter((c) => c.custom || c.keywords.length);

  const cats = Object.entries(fin.byCategory).sort((a, b) => b[1] - a[1]);
  const maxC = cats[0]?.[1] ?? 1;
  const tx = [
    ...fin.expenses.map((e) => ({ id: e.id, kind: "expense" as const, date: e.date, cents: e.amountCents ?? 0, desc: e.description, cat: e.categoryKey, method: e.method, at: e.createdAt, fixed: !!e.recurringItemId })),
    ...fin.incomes.map((i) => ({ id: i.id, kind: "income" as const, date: i.date, cents: i.amountCents, desc: i.description, cat: i.categoryKey, method: null, at: i.createdAt, fixed: !!i.recurringItemId })),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.at.getTime() - a.at.getTime()).slice(0, 40);
  const subCards = new Map((await db.select({ id: creditCards.id, name: creditCards.name }).from(creditCards).where(and(eq(creditCards.userId, user.id), eq(creditCards.active, true)))).map((c) => [c.id, c.name]));
  const subsMonthly = subs.reduce((a, s) => a + (s.cycle === "YEARLY" ? s.amountCents / 12 : s.amountCents), 0);

  return (
    <>
      <PageHeader title="Dinheiro" subtitle={`Este mês · ${MESES[Number(today.slice(5, 7)) - 1]}`} />
      <FinanceTabs active="resumo" />
      <div className="flex flex-col gap-3">
        {sp.bemvindo && (
          <div className="card flex flex-col gap-2 border-accent/40 bg-accent-soft">
            <b className="font-display text-xl">🎉 Pronto, seu mês está montado!</b>
            <p className="text-[15px] text-ink-2">Aqui você vê quanto entrou, quanto saiu e quanto ainda dá pra gastar. As contas fixas aparecem em “Contas a pagar”, e a Nina te avisa antes de cada uma vencer.</p>
            <p className="text-[15px] text-ink-2">Daqui pra frente, é só contar para a Nina: <b>“gastei 30 no almoço”</b>.</p>
            <Link href="/nina" className="btn mt-1 flex w-full justify-center">Falar com a Nina</Link>
          </div>
        )}
        {closing && (
          <div className={`card flex flex-col gap-3 ${closing.resultCents > 0 ? "bg-accent-soft" : "bg-bad-soft"}`}>
            <div>
              <div className="eyebrow mb-1">Fechamento de {monthLabel(closing.month)}</div>
              <p className="text-[15px]">
                {closing.resultCents > 0
                  ? <><b>{monthLabel(closing.month)[0].toUpperCase() + monthLabel(closing.month).slice(1)} fechou com sobra de <span className="num text-good">{brl(closing.resultCents)}</span>.</b> O que você quer fazer com esse dinheiro?</>
                  : <><b>{monthLabel(closing.month)[0].toUpperCase() + monthLabel(closing.month).slice(1)} fechou no vermelho em <span className="num text-bad">{brl(-closing.resultCents)}</span>.</b> Como você quer acertar?</>}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <form action={decideClosingAction.bind(null, "RESERVE")}><button className="btn w-full">{closing.resultCents > 0 ? "🐷 Guardar na reserva" : "🐷 Cobrir com a reserva"}</button></form>
              <form action={decideClosingAction.bind(null, "CARRY")}><button className="btn btn-ghost w-full">{closing.resultCents > 0 ? `➕ Somar em ${monthLabel(today.slice(0, 7))}` : `➖ Descontar de ${monthLabel(today.slice(0, 7))}`}</button></form>
              <form action={decideClosingAction.bind(null, "IGNORE")}><button className="w-full py-1 text-sm font-semibold text-ink-3 underline">Deixar como está</button></form>
            </div>
          </div>
        )}
        <div className="card" id="saude">
          <div className="eyebrow mb-2">❤️ Saúde financeira do mês</div>
          <HealthBar h={health} />
        </div>
        <div className="card">
          <div className="grid grid-cols-2 gap-3">
            <div><div className="text-[13px] font-semibold text-ink-3">Receitas</div><div className="num font-display text-[26px] font-semibold text-good">{brl(fin.incomeCents)}</div></div>
            <div><div className="text-[13px] font-semibold text-ink-3">Despesas</div><div className="num font-display text-[26px] font-semibold">{brl(fin.expenseCents)}</div>
              {fin.cardCents > 0 && <div className="text-[12px] leading-snug text-ink-3">{brl(fin.launchedCents)} lançados + {brl(fin.cardCents)} de faturas pagas</div>}</div>
          </div>
          <div className="mt-3 border-t border-line pt-3">
            <div className="text-[13px] font-semibold text-ink-3">Saldo</div>
            <div className={`num font-display text-[26px] font-semibold ${fin.balanceCents < 0 ? "text-bad" : ""}`}>{brl(fin.balanceCents)}</div>
          </div>
          {fin.cardInvoices.length > 0 && (
            <div className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-sm">
              <div className="mb-1 text-[13px] font-semibold text-ink-3">💳 Faturas do cartão deste mês</div>
              {fin.cardInvoices.map((f) => (
                <div key={f.cardId + f.dueDate} className="flex items-center justify-between gap-2 py-1">
                  <span className="min-w-0">{f.cardName} · vence {fmtShort(f.dueDate)} · {f.paid ? <span className="font-semibold text-good">paga ✓</span> : "a pagar"}</span>
                  <span className="flex items-center gap-2"><b className="num">{brl(f.cents)}</b>{!f.paid && <SmallButton action={payInvoiceAction.bind(null, f.cardId, f.dueDate)}>Paguei</SmallButton>}</span>
                </div>
              ))}
              <div className="mt-1 text-[12px] text-ink-3">A fatura só sai do seu saldo quando você marca como paga (aqui ou dizendo à Nina “paguei o cartão”). Até lá, o “Posso gastar?” já separa esse valor.</div>
            </div>
          )}
        </div>

        <div className="card" id="posso-gastar">
          <div className="eyebrow mb-1">💡 Posso gastar?</div>
          {budget.hasIncome ? (
            <>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className={`num font-display text-[30px] font-semibold leading-tight ${budget.marginCents < 0 ? "text-bad" : "text-good"}`}>{budget.marginCents < 0 ? brl(budget.marginCents) : brl(budget.freeCents)}</div>
                  <div className="text-[13px] text-ink-3">{budget.marginCents < 0 ? "no vermelho este mês" : `livres este mês · ~${brl(budget.perDayCents)}/dia nos próximos ${budget.daysLeft} dias`}</div>
                </div>
              </div>
              <details className="mt-2">
                <summary className="cursor-pointer text-[13px] font-semibold text-accent">Como calculei</summary>
                <div className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
                  <span>Já recebido</span><b className="num text-good">{brl(budget.receivedCents)}</b>
                  {budget.expectedIncomeCents > 0 && <><span>Receitas fixas que ainda vão cair</span><b className="num text-good">{brl(budget.expectedIncomeCents)}</b></>}
                  <span>Já gasto (inclui parcelas do mês)</span><b className="num">− {brl(budget.spentCents)}</b>
                  {budget.pendingBillsCents > 0 && <><span>Contas a pagar</span><b className="num">− {brl(budget.pendingBillsCents)}</b></>}
                  {budget.fixedToComeCents > 0 && <><span>Despesas fixas que ainda vão sair</span><b className="num">− {brl(budget.fixedToComeCents)}</b></>}
                  {budget.subscriptionsCents > 0 && <><span>Assinaturas que ainda vão cobrar</span><b className="num">− {brl(budget.subscriptionsCents)}</b></>}
                  <span className="border-t border-line pt-1 font-semibold">Margem do mês</span><b className="num border-t border-line pt-1">{brl(budget.marginCents)}</b>
                  <span className="text-ink-3">Folga para imprevistos (10% da renda)</span><b className="num text-ink-3">− {brl(budget.cushionCents)}</b>
                  <span className="text-ink-3">Mês que vem (previsto)</span><b className="num text-ink-3">{brl(budget.next.marginCents)}</b>
                </div>
              </details>
              <form className="mt-3 grid grid-cols-[1fr_6.5rem] gap-2 border-t border-line pt-3" action="/financeiro#posso-gastar">
                <input name="valor" required inputMode="decimal" pattern="[0-9.,]+" defaultValue={sp.valor ?? ""} placeholder={`Quero comprar algo de ${sym}…`} className="field" aria-label="Valor da compra" />
                <select name="parcelas" defaultValue={String(simN)} className="field" aria-label="Parcelas">
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === 1 ? "À vista" : `${n}x`}</option>)}
                </select>
                <button className="btn col-span-2">Posso comprar?</button>
              </form>
              {sim && (
                <p className={`mt-3 rounded-xl px-3 py-2 text-[15px] ${sim.r.verdict === "ok" ? "bg-accent-soft" : sim.r.verdict === "apertado" ? "bg-warn-soft" : "bg-bad-soft"}`}>{sim.text}</p>
              )}
            </>
          ) : <Empty>Me conta sua renda e eu calculo quanto você pode gastar sem se apertar. Diga: “meu salário de 4.000 cai todo dia 5”.</Empty>}
        </div>

        <div className="card flex flex-col gap-2" id="reserva">
          <div className="flex items-baseline justify-between">
            <div className="eyebrow">🐷 Minha reserva</div>
            <span className="num font-display text-[22px] font-semibold text-good">{brl(reserve)}</span>
          </div>
          <p className="text-[13px] text-ink-3">Dinheiro guardado fora das contas do mês. No fim de cada mês você escolhe se a sobra vem para cá ou passa para o mês seguinte.</p>
          {reserveLog.length > 0 && (
            <details>
              <summary className="cursor-pointer text-[13px] font-semibold text-accent">Últimos movimentos</summary>
              <div className="mt-1">
                {reserveLog.map((r) => (
                  <div key={r.id} className="flex justify-between py-1 text-sm"><span>{r.description} <span className="text-ink-3">· {fmtBR(r.date).slice(0, 5)}</span></span><b className={`num ${r.amountCents < 0 ? "text-bad" : "text-good"}`}>{r.amountCents < 0 ? "− " : "+ "}{brl(Math.abs(r.amountCents))}</b></div>
                ))}
              </div>
            </details>
          )}
          <ReserveForm hasBalance={reserve > 0} />
        </div>

        <div className="card" id="conversor">
          <div className="eyebrow mb-2">💱 Conversor de moedas</div>
          {fx ? (
            <>
              <form action="/financeiro#conversor" className="grid grid-cols-[1fr_auto_auto] items-center gap-2">
                <input name="cv" required inputMode="decimal" pattern="[0-9.,]+" defaultValue={sp.cv ?? ""} placeholder="Valor" className="field" aria-label="Valor" />
                <select name="de" defaultValue={cvDe} className="field" aria-label="De">
                  {Object.entries(CURRENCIES).map(([k, c]) => <option key={k} value={k}>{c.flag} {k}</option>)}
                </select>
                <select name="para" defaultValue={cvPara} className="field" aria-label="Para">
                  {Object.entries(CURRENCIES).map(([k, c]) => <option key={k} value={k}>→ {c.flag} {k}</option>)}
                </select>
                <button className="btn col-span-3">Converter</button>
              </form>
              {cvOut !== null && (
                <p className="mt-3 rounded-xl bg-accent-soft px-3 py-2 text-[15px]">
                  <b className="num">{brl(Math.round(cvValor * 100), cvDe)}</b> = <b className="num">{brl(cvOut, cvPara)}</b>
                </p>
              )}
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink-3">
                {(["USD", "EUR", "BRL"] as Currency[]).filter((c) => c !== myCur).map((c) => (
                  <span key={c}>1 {CURRENCIES[c].symbol} = <b className="num">{brl(Math.round(rate(c, myCur, fx) * 100), myCur)}</b></span>
                ))}
                <span>· cotação de {fmtBR(fx.day)}</span>
              </div>
            </>
          ) : <Empty>Não consegui buscar a cotação agora. Tente de novo mais tarde.</Empty>}
        </div>

        <div className="card">
          <div className="eyebrow mb-2">🔁 Fixos todo mês</div>
          {fixos.items.length > 0 && (
            <div className="mb-2 grid grid-cols-3 gap-2 rounded-xl bg-surface-2 p-3 text-sm">
              <div><div className="text-ink-3">Entra</div><b className="num text-good">{brl(fixos.incomeCents)}</b></div>
              <div><div className="text-ink-3">Sai</div><b className="num">{brl(fixos.expenseCents)}</b></div>
              <div><div className="text-ink-3">Sobra</div><b className={`num ${fixos.leftoverCents < 0 ? "text-bad" : ""}`}>{brl(fixos.leftoverCents)}</b></div>
            </div>
          )}
          {fixos.items.length ? fixos.items.map((f) => {
            const inc = f.kind === "INCOME";
            const how = inc ? "entra sozinha" : f.kind === "EXPENSE" ? "lança sozinha" : "te aviso para pagar";
            return (
              <div key={f.id} className="row">
                <span className="text-xl">{inc ? "💵" : category(f.categoryKey ?? "casa").emoji}</span>
                <div className="min-w-0 flex-1">
                  <div className="font-medium [overflow-wrap:anywhere]">{f.name}</div>
                  <div className="text-[13px] text-ink-3">Todo dia {f.dayOfMonth} · {how}</div>
                </div>
                <span className={`num whitespace-nowrap font-semibold ${inc ? "text-good" : ""}`}>{f.amountCents ? `${inc ? "+" : "−"} ${brl(f.amountCents)}` : "—"}</span>
                <XButton action={cancelFixed.bind(null, f.id)} label={`Parar de lançar ${f.name}`} />
              </div>
            );
          }) : <Empty>Diga “meu salário de 4.200 cai todo dia 5” ou “pago 1.500 de aluguel todo dia 10”. Eu lanço sozinha todo mês.</Empty>}
          <details className="mt-2 border-t border-line pt-2">
            <summary className="cursor-pointer py-1 text-sm font-semibold text-accent">+ Adicionar fixo</summary>
            <form action={addFixed} className="mt-2 flex flex-col gap-2">
              <select name="tipo" className="field" defaultValue="receita" aria-label="Tipo">
                <option value="receita">Receita fixa (entra sozinha)</option>
                <option value="despesa">Despesa fixa (lança sozinha)</option>
                <option value="conta">Conta fixa (me avisa para pagar)</option>
              </select>
              <input name="name" required maxLength={80} placeholder="Nome (ex.: Salário, Aluguel)" className="field" aria-label="Nome" />
              <div className="grid grid-cols-2 gap-2">
                <input name="amount" required inputMode="decimal" pattern="[0-9.,]+" placeholder={`Valor (${sym})`} className="field" aria-label="Valor" />
                <input name="day" required type="number" min={1} max={31} inputMode="numeric" placeholder="Todo dia…" className="field" aria-label="Dia do mês" />
              </div>
              <button className="btn">Salvar</button>
            </form>
          </details>
        </div>

        <div className="card">
          <div className="eyebrow mb-1">Contas a pagar</div>
          {faturas.map((f) => (
            <div key={f.cardId + f.dueDate} className="row">
              <div className="min-w-0 flex-1">
                <div className="font-medium">💳 Fatura {f.cardName}</div>
                <div className="text-[13px] text-ink-3">{brl(f.totalCents)}</div>
              </div>
              <span className={`pill ${f.dueDate < today ? "pill-bad" : f.dueDate <= today ? "pill-warn" : "pill-ok"}`}>{f.dueDate < today ? "Vencida" : f.dueDate === today ? "Hoje" : fmtShort(f.dueDate)}</span>
              <SmallButton action={payInvoiceAction.bind(null, f.cardId, f.dueDate)}>Paguei</SmallButton>
            </div>
          ))}
          {bills.length ? bills.map((b) => {
            const late = b.dueDate! < today;
            return (
              <div key={b.id} className="row">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{b.description}</div>
                  <div className="text-[13px] text-ink-3">{b.recurringItemId ? "Mensal · " : ""}{b.amountCents ? brl(b.amountCents) : "Valor a definir"}</div>
                </div>
                <span className={`pill ${late ? "pill-bad" : b.dueDate! <= today ? "pill-warn" : "pill-ok"}`}>{late ? "Vencida" : relDay(b.dueDate!, today) === "Hoje" ? "Hoje" : fmtShort(b.dueDate!)}</span>
                <SmallButton action={payBill.bind(null, b.id)}>Paguei</SmallButton>
              </div>
            );
          }) : faturas.length ? null : <Empty>Nenhuma conta pendente. Diga “minha conta de luz vence todo dia 10”.</Empty>}
        </div>

        <div className="card">
          <div className="eyebrow mb-1">Por categoria</div>
          {cats.length ? cats.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-2">
              <span>{category(k).emoji} {category(k).name}</span>
              <span className="num font-semibold">{brl(v)}</span>
              <div className="col-span-2 h-2 overflow-hidden rounded-full bg-surface-2"><i className="block h-full rounded-full bg-accent" style={{ width: `${Math.max(3, (v / maxC) * 100)}%` }} /></div>
            </div>
          )) : <Empty>Sem despesas este mês. Diga “gastei 45 reais no almoço”.</Empty>}
          {fin.cardCents > 0 && cats.length > 0 && <p className="mt-2 text-[13px] text-ink-3">Inclui {brl(fin.cardCents)} de faturas do cartão já pagas (veja em Cartões).</p>}
        </div>

        <div className="card">
          <div className="eyebrow mb-1">🏷️ Minhas categorias</div>
          {myCats.length ? myCats.map((c) => (
            <div key={c.key} className="row">
              <span className="text-xl">{c.emoji}</span>
              <div className="min-w-0 flex-1">
                <div className="font-medium">{c.name}{c.kind === "INCOME" ? <span className="ml-2 text-[12px] font-semibold text-good">receita</span> : null}</div>
                <div className="text-[13px] text-ink-3 [overflow-wrap:anywhere]">{c.keywords.length ? `Entra aqui: ${c.keywords.join(", ")}` : "Sem palavras-chave"}</div>
              </div>
              {c.custom && <XButton action={deleteCategory.bind(null, c.name)} label={`Apagar categoria ${c.name}`} />}
            </div>
          )) : <Empty>Crie as suas falando com a Nina: “barbearia vai na categoria Beleza” ou “cria a categoria Pet com ração e veterinário”.</Empty>}
          <details className="mt-2 border-t border-line pt-2">
            <summary className="cursor-pointer py-1 text-sm font-semibold text-accent">+ Nova categoria</summary>
            <form action={addCategoryForm} className="mt-2 flex flex-col gap-2">
              <div className="grid grid-cols-[4.5rem_1fr] gap-2">
                <input name="emoji" maxLength={8} placeholder="🏷️" className="field text-center" aria-label="Emoji" />
                <input name="name" required maxLength={40} placeholder="Nome (ex.: Beleza)" className="field" aria-label="Nome da categoria" />
              </div>
              <input name="keywords" maxLength={400} placeholder="O que entra nela (ex.: barbearia, manicure)" className="field" aria-label="Palavras-chave" />
              <select name="kind" className="field" defaultValue="expense" aria-label="Tipo">
                <option value="expense">Categoria de despesa</option>
                <option value="income">Categoria de receita</option>
              </select>
              <button className="btn">Salvar</button>
              <p className="text-[13px] text-ink-3">Os lançamentos antigos com essas palavras mudam de categoria na hora.</p>
            </form>
          </details>
        </div>

        {fam && (
          <div className="card">
            <div className="mb-1 flex items-baseline justify-between"><div className="eyebrow">👨‍👩‍👧 Gastos da casa</div><b className="num">{brl(fam.totalCents)}</b></div>
            {fam.expenses.length ? fam.expenses.slice(0, 15).map((e) => (
              <div key={e.id} className="row">
                <span className="text-xl">{category(e.categoryKey).emoji}</span>
                <div className="min-w-0 flex-1"><div className="font-medium">{e.description}</div><div className="text-[13px] text-ink-3">{relDay(e.date, today)} · {category(e.categoryKey).name}</div></div>
                <span className="num whitespace-nowrap font-semibold">− {brl(e.amountCents ?? 0)}</span>
              </div>
            )) : <Empty>Diga “gastei 300 no mercado da casa” para registrar um gasto da família.</Empty>}
          </div>
        )}

        <div className="card">
          <div className="eyebrow mb-2">Lançamentos do mês</div>
          {fin.cardInvoices.filter((f) => f.paid).map((f) => (
            <Link key={"inv" + f.cardId + f.dueDate} href="/financeiro/cartoes" className="row">
              <span className="text-xl">💳</span>
              <div className="min-w-0 flex-1">
                <div className="font-medium">Fatura {f.cardName}</div>
                <div className="text-[13px] text-ink-3">{f.paidAt ? `paga ${relDay(todayIn(user.timezone, f.paidAt), today)}` : "paga"} · vencimento {fmtShort(f.dueDate)}</div>
              </div>
              <span className="num whitespace-nowrap font-semibold">− {brl(f.cents)}</span>
            </Link>
          ))}
          {tx.length ? tx.map((t) => (
            <div key={t.kind + t.id} className="row">
              <span className="text-xl">{category(t.cat).emoji}</span>
              <div className="min-w-0 flex-1">
                <div className="font-medium [overflow-wrap:anywhere]">{t.desc}</div>
                <div className="text-[13px] text-ink-3">{relDay(t.date, today)} · {category(t.cat).name}{t.method ? ` · ${METHOD_LABEL[t.method]}` : ""}{t.fixed ? " · 🔁 fixo" : ""}</div>
              </div>
              <span className={`num whitespace-nowrap font-semibold ${t.kind === "income" ? "text-good" : ""}`}>{t.kind === "income" ? "+" : "−"} {brl(t.cents)}</span>
              <XButton action={(t.kind === "income" ? deleteIncome : deleteExpense).bind(null, t.id)} label={`Apagar ${t.desc}`} />
            </div>
          )) : fin.cardInvoices.some((f) => f.paid) ? null : <Empty>Nada registrado ainda.</Empty>}
        </div>

        {subs.length > 0 && (
          <div className="card">
            <div className="eyebrow mb-2">🔄 Assinaturas</div>
            {subs.map((s) => (
              <div key={s.id} className="row"><div className="min-w-0 flex-1 font-medium">{s.name}
                <div className="text-[13px] font-normal text-ink-3">{s.cardId && subCards.has(s.cardId) ? `💳 Cartão ${subCards.get(s.cardId)}` : "💵 Desconta da receita"}{s.billingDay && s.nextBilling ? ` · lanço sozinha dia ${s.billingDay}` : " · sem dia de cobrança"}</div></div>
                <span className="num font-semibold">{brl(s.amountCents)}{s.cycle === "YEARLY" ? "/ano" : ""}</span></div>
            ))}
            <div className="mt-2 grid grid-cols-2 gap-3 border-t border-line pt-3 text-sm">
              <div><div className="text-ink-3">Total mensal</div><b className="num">{brl(Math.round(subsMonthly))}</b></div>
              <div><div className="text-ink-3">Total anual estimado</div><b className="num">{brl(Math.round(subsMonthly * 12))}</b></div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
