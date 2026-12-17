import { getDb } from "@/db";
import { requirePageAccess } from "@/lib/session";
import { PLANS, yearlyCents, type PlanId } from "@/lib/plans";
import { brl } from "@/lib/money";
import { fmtBR } from "@/lib/dates";
import { billingEnabled, cardTrial, currentBilling, isPix, trialEligible, CARD_TRIAL_DAYS } from "@/lib/billing";
import { addDays } from "@/lib/dates";
import { todayIn } from "@/lib/dates";
import { CancelSubscription } from "@/components/CancelSubscription";
import { lastCanceled } from "@/lib/billing";
import { CheckoutForm } from "@/components/CheckoutForm";
import { PageHeader } from "@/components/ui";
import { usageSummary } from "@/lib/usage";
import { VoucherForm } from "@/components/VoucherForm";

const FEATURES: Record<PlanId, string[]> = {
  FREE: ["50 conversas com a Nina por mês", "Agenda e lembretes", "Tarefas", "Lista de compras"],
  PREMIUM: ["Conversas praticamente ilimitadas", "Financeiro: gastos, contas e saldo", "Memória da Nina", "Falar por áudio", "Documentos, garantias e assinaturas", "Avisos antes das contas vencerem"],
  FAMILY: ["Tudo do Premium", "Até 5 pessoas", "Agenda e tarefas compartilhadas", "Lista de compras da família", "Financeiro compartilhado (opcional)"],
};

export default async function PlanosPage({ searchParams }: { searchParams: Promise<{ pago?: string; cancelada?: string; teste?: string; bemvindo?: string; voucher?: string }> }) {
  const sp = await searchParams;
  const { user, access } = await requirePageAccess();
  const billing = await currentBilling(getDb(), user.id);
  const canceled = !billing ? await lastCanceled(getDb(), user.id) : null;
  const stillUntil = canceled?.currentPeriodEnd && canceled.currentPeriodEnd >= todayIn(user.timezone) && user.plan !== "FREE" ? canceled.currentPeriodEnd : null;
  const enabled = billingEnabled();
  const inherited = access.plan !== access.ownPlan;
  const mine = user.plan as PlanId; // plano assinado (o teste grátis não conta aqui)
  const inTrial = !!access.trial?.active;
  const [canTrial, ct] = await Promise.all([trialEligible(getDb(), user.id), cardTrial(getDb(), user)]);
  const firstCharge = fmtBR(addDays(todayIn(user.timezone), CARD_TRIAL_DAYS));
  const showUsage = mine === "FREE" && !inherited && !!access.trial;
  const usage = showUsage ? await usageSummary(getDb(), user.id) : null;
  const perDay = brl(Math.round(PLANS.PREMIUM.priceCents / 30), "BRL");

  return (
    <>
      <PageHeader title="Planos" subtitle={inTrial ? `${access.trial!.voucher ? "Voucher" : "Teste grátis"}: tudo liberado por mais ${access.trial!.daysLeft} dia${access.trial!.daysLeft === 1 ? "" : "s"}` : `Seu plano: ${PLANS[access.plan].name}${inherited ? " (pela sua família)" : ""}`} />
      {sp.pago && billing?.status !== "ACTIVE" && (
        <p className="card mb-3 bg-accent-soft text-[15px]">✅ Pagamento enviado! Assim que o Asaas confirmar (normalmente em segundos), seu plano é ativado. Recarregue a página em instantes.</p>
      )}
      {sp.teste && billing?.status !== "ACTIVE" && (
        <p className="card mb-3 bg-accent-soft text-[15px]">✅ Cartão cadastrado! Assim que o Asaas confirmar (normalmente em segundos), seus 7 dias grátis começam. Recarregue a página em instantes.</p>
      )}
      {sp.bemvindo && canTrial && !ct && (
        <div className="card mb-3 flex flex-col gap-1 bg-accent-soft text-[15px]">
          <b className="font-display text-lg">🎁 Comece seus 7 dias grátis</b>
          <p>Escolha o Premium ou o Família e cadastre o cartão. Você usa tudo de graça e a primeira cobrança só acontece em <b>{firstCharge}</b>. Se cancelar antes, não paga nada.</p>
          <p className="text-[13px] text-ink-3">Se preferir, dá para continuar no plano Grátis (agenda, tarefas e compras).</p>
        </div>
      )}
      {ct && <p className="card mb-3 bg-accent-soft text-[15px]">🎁 <b>Teste grátis do {PLANS[ct.plan].name}</b> até {fmtBR(ct.chargeDate)}. A primeira cobrança de <b>{brl(ct.valueCents, "BRL")}</b> no cartão acontece nesse dia. Se não quiser continuar, cancele antes e não paga nada.</p>}
      {mine === "FREE" && !inherited && !access.trial?.voucher && <VoucherForm initial={(sp.voucher ?? "").slice(0, 40)} />}
      {inTrial && access.trial!.voucher && <p className="card mb-3 bg-accent-soft text-[15px]">🎟️ Seu voucher está ativo: o Premium inteiro liberado até <b>{fmtBR(access.trial!.endsAt.toLocaleDateString("en-CA", { timeZone: user.timezone }))}</b>, sem cartão. Depois disso a conta volta para o Grátis e seus dados continuam guardados. Se quiser continuar sem interrupção, é só assinar quando quiser.</p>}
      {inTrial && !access.trial!.voucher && <p className="card mb-3 bg-accent-soft text-[15px]">🎁 Você está no teste grátis de 7 dias, com o Premium inteiro liberado e sem cartão. Depois dele, a conta volta para o Grátis (agenda, tarefas e compras) e seus dados continuam guardados. Assine agora e continue sem interrupção.</p>}
      {usage && (usage.spends + usage.fixed + usage.reminders) > 0 && (
        <div className="card mb-3 flex flex-col gap-2">
          <b className="font-display text-lg">{inTrial ? "O que a Nina já organizou pra você" : "Tudo isso continua guardado"}</b>
          <div className="grid grid-cols-2 gap-2 text-center">
            {[[usage.spends, usage.spends === 1 ? "gasto anotado" : "gastos anotados", usage.spentCents ? brl(usage.spentCents, "BRL") : ""], [usage.fixed, usage.fixed === 1 ? "conta ou receita fixa" : "contas e receitas fixas", "com aviso antes de vencer"], [usage.reminders, usage.reminders === 1 ? "lembrete" : "lembretes", ""], [usage.chats, usage.chats === 1 ? "conversa com a Nina" : "conversas com a Nina", ""]]
              .filter(([n]) => (n as number) > 0).map(([n, l, x]) => (
                <div key={l as string} className="rounded-2xl bg-surface-2 px-2 py-3"><div className="num font-display text-2xl font-bold">{n as number}</div><div className="text-[13px] text-ink-2">{l as string}</div>{x ? <div className="text-[12px] text-ink-3">{x as string}</div> : null}</div>
              ))}
          </div>
          <p className="text-[14px] text-ink-2">Continue com tudo isso por <b>{brl(PLANS.PREMIUM.priceCents, "BRL")}/mês</b>, uns <b>{perDay} por dia</b>. Sem fidelidade: cancela quando quiser.</p>
        </div>
      )}
      {sp.cancelada && <p className="card mb-3 text-[15px]">✅ Pronto, a assinatura foi cancelada. Não haverá novas cobranças.</p>}
      {stillUntil && <p className="card mb-3 text-[15px]">Sua assinatura do <b>{PLANS[canceled!.plan as PlanId].name}</b> foi cancelada. Você continua com acesso até <b>{fmtBR(stillUntil)}</b>. Se mudar de ideia, é só assinar de novo.</p>}
      {user.currency !== "BRL" && <p className="mb-3 text-[13px] text-ink-3">Os planos são cobrados em reais (R$).</p>}
      {billing && (
        <div className="card mb-3 flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <b className="font-display text-lg">{PLANS[billing.plan as PlanId].name}</b>
            <span className={`pill ${billing.status === "ACTIVE" ? "pill-ok" : billing.status === "OVERDUE" ? "pill-bad" : "pill-warn"}`}>
              {{ ACTIVE: "Ativa", PENDING: "Aguardando pagamento", OVERDUE: "Pagamento atrasado", CANCELED: "Cancelada" }[billing.status]}
            </span>
          </div>
          <p className="text-sm text-ink-2">{{
            CREDIT_CARD: "💳 Cobrança automática no cartão todo mês",
            PIX: `⚡ Pix mensal de ${brl(billing.valueCents, "BRL")}`,
            PIX_YEARLY: `🎁 Pix anual de ${brl(billing.valueCents, "BRL")} (10% de desconto)`,
          }[billing.method] ?? "Fatura mensal (Pix, boleto ou cartão)"}</p>
          {billing.currentPeriodEnd && <p className="text-sm text-ink-2">{billing.status === "ACTIVE" && billing.method === "CREDIT_CARD" ? `Próxima cobrança no cartão: ${fmtBR(billing.currentPeriodEnd)}.` : `Pago até ${fmtBR(billing.currentPeriodEnd)}.`}</p>}
          {isPix(billing.method) && billing.status === "ACTIVE" && billing.nextDueDate && <p className="text-sm font-semibold">O Pix {billing.method === "PIX_YEARLY" ? "da renovação" : "do próximo mês"} já está disponível. Vence em {fmtBR(billing.nextDueDate)}.</p>}
          {isPix(billing.method) && billing.status === "PENDING" && <p className="text-sm text-ink-2">Pague o Pix pelo app do seu banco. Assim que cair (normalmente em segundos), o plano é liberado.</p>}
          {(billing.status !== "ACTIVE" || (isPix(billing.method) && billing.nextDueDate)) && billing.lastInvoiceUrl && (
            <a href={billing.lastInvoiceUrl} target="_blank" rel="noopener noreferrer" className="btn w-fit">{isPix(billing.method) ? "Pagar com Pix" : billing.method === "CREDIT_CARD" && billing.status === "PENDING" ? "Concluir pagamento com cartão" : "Pagar"}</a>
          )}
          {billing.status === "OVERDUE" && <p className="text-sm text-bad">Pague em até 7 dias para não perder os recursos do plano.</p>}
          <CancelSubscription trialUntil={ct ? fmtBR(ct.chargeDate) : null} pix={isPix(billing.method)} planName={PLANS[billing.plan as PlanId].name} until={billing.status === "ACTIVE" && billing.currentPeriodEnd ? fmtBR(billing.currentPeriodEnd) : null} pendingOnly={billing.status === "PENDING"} />
        </div>
      )}
      {!enabled && <p className="card mb-3 text-sm text-ink-2">Pagamentos ainda não configurados neste servidor (ASAAS_API_KEY).</p>}
      <div className="flex flex-col gap-3">
        {(["FREE", "PREMIUM", "FAMILY"] as const).map((p) => {
          const current = mine === p;
          return (
            <div key={p} className={`card flex flex-col gap-3 ${current ? "border-accent" : ""}`}>
              <div className="flex items-baseline justify-between">
                <h2 className="text-xl font-semibold">{PLANS[p].name}</h2>
                <span className="num font-display text-lg font-semibold">{PLANS[p].priceCents ? `${brl(PLANS[p].priceCents, "BRL")}/mês` : "Grátis"}</span>
              </div>
              {p !== "FREE" && <p className="-mt-2 text-[13px] text-ink-3">ou {brl(yearlyCents(p), "BRL")}/ano no Pix <b className="text-accent">(10% off)</b></p>}
              <ul className="flex flex-col gap-1 text-[15px] text-ink-2">{FEATURES[p].map((f) => <li key={f}>✓ {f}</li>)}</ul>
              {current ? <span className="pill pill-ok w-fit">{inTrial && p === "FREE" ? (access.trial!.voucher ? "Depois do voucher" : "Depois do teste") : "Seu plano"}</span>
                : p !== "FREE" && enabled && !(billing?.status === "ACTIVE" && billing.plan === p) && (
                  <CheckoutForm plan={p} label={canTrial ? `Testar ${PLANS[p].name} 7 dias grátis` : `Assinar ${PLANS[p].name}`} name={user.name} trialUntil={canTrial ? firstCharge : null}
                    monthly={brl(PLANS[p].priceCents, "BRL")} perDay={brl(Math.round(PLANS[p].priceCents / 30), "BRL")} yearly={brl(yearlyCents(p), "BRL")} yearlyPerMonth={brl(Math.round(yearlyCents(p) / 12), "BRL")} />
                )}
            </div>
          );
        })}
      </div>
    </>
  );
}
