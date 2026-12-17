/**
 * Alertas inteligentes, calculados a partir dos dados (sem job em segundo plano no MVP).
 * Poucos e relevantes: no máximo 4 na tela inicial, ordenados por importância.
 * Cada alerta tem uma chave estável para poder ser dispensado (tabela notifications).
 */
import type { Deadline, Document, Event, Expense, Reminder, ShoppingItem, Task, Warranty } from "@/db/schema";
import { addDays, diffDays, fmtBR, fmtShort, relDay, todayIn } from "../dates";
import { brl } from "../money";
import { occursOn } from "../recurrence";

export type Alert = { key: string; kind: string; icon: string; text: string; level: "info" | "warn" | "bad"; weight: number };

export function computeAlerts(input: {
  today: string; tz: string;
  events: Event[]; bills: Expense[]; tasks: Task[]; shopping: ShoppingItem[]; reminders: Reminder[];
  docs?: Document[]; warranties?: Warranty[];
  invoices?: { cardId: string; cardName: string; dueDate: string; totalCents: number }[];
  deadlines?: Deadline[];
}): Alert[] {
  const { today, tz } = input;
  const out: Alert[] = [];
  const tomorrow = addDays(today, 1);

  for (const ev of input.events) {
    if (occursOn(ev, tomorrow)) {
      out.push({ key: `ev:${ev.id}:${tomorrow}`, kind: "event_tomorrow", icon: "🔔", level: "info", weight: 3,
        text: `Amanhã você tem ${ev.title.toLowerCase()}${ev.time ? ` às ${ev.time}` : ""}.` });
    }
    if (ev.remindDaysBefore && ev.remindDaysBefore > 1) {
      const target = addDays(today, ev.remindDaysBefore);
      if (occursOn(ev, target)) out.push({ key: `evr:${ev.id}:${target}`, kind: "event_soon", icon: "🔔", level: "info", weight: 3,
        text: `${ev.title} ${relDay(target, today).toLowerCase()}${ev.time ? ` às ${ev.time}` : ""}.` });
    }
  }

  for (const b of input.bills) {
    if (!b.dueDate) continue;
    const n = diffDays(today, b.dueDate);
    const v = b.amountCents ? ` (${brl(b.amountCents)})` : "";
    if (n < 0) out.push({ key: `bill:${b.id}`, kind: "bill_late", icon: "⚠️", level: "bad", weight: 6, text: `${b.description} venceu ${n === -1 ? "ontem" : `há ${-n} dias`}${v}.` });
    else if (n === 0) out.push({ key: `bill:${b.id}:0`, kind: "bill_due", icon: "⚠️", level: "bad", weight: 5, text: `${b.description} vence hoje${v}.` });
    else if (n <= 2) out.push({ key: `bill:${b.id}:${n}`, kind: "bill_due", icon: "⚠️", level: "warn", weight: 4, text: `${b.description} vence ${n === 1 ? "amanhã" : "em 2 dias"}${v}.` });
  }

  for (const f of input.invoices ?? []) {
    const n = diffDays(today, f.dueDate);
    const k = `inv:${f.cardId}:${f.dueDate}`;
    const v = ` (${brl(f.totalCents)})`;
    const hint = ` Já pagou? Toque em Paguei ou diga “paguei o ${f.cardName}”.`;
    // em aberto depois do vencimento: avisa no dia seguinte e de novo a cada 3 dias (até 30 dias), enquanto não for marcada como paga
    if (n < 0) out.push({ key: `${k}:late:${-n === 1 ? 0 : Math.min(10, Math.floor(-n / 3))}`, kind: "bill_late", icon: "💳", level: "bad", weight: 6,
      text: `A fatura do ${f.cardName} venceu ${n === -1 ? "ontem" : `há ${-n} dias`} e ainda está em aberto${v}.${hint}` });
    else if (n === 0) out.push({ key: `${k}:0`, kind: "bill_due", icon: "💳", level: "bad", weight: 5, text: `A fatura do ${f.cardName} vence hoje${v}. Depois de pagar, toque em Paguei ou diga “paguei o ${f.cardName}”.` });
    else if (n <= 3) out.push({ key: `${k}:${n}`, kind: "bill_due", icon: "💳", level: "warn", weight: 4, text: `A fatura do ${f.cardName} vence ${n === 1 ? "amanhã" : `em ${n} dias`}${v}.` });
  }

  const late = input.tasks.filter((t) => t.dueDate && t.dueDate < today);
  if (late.length) out.push({ key: `late:${today}:${late.length}`, kind: "task_late", icon: "🔴", level: "bad", weight: 5,
    text: late.length === 1 ? `A tarefa "${late[0].title}" está atrasada.` : `${late.length} tarefas estão atrasadas.` });

  const stale = input.shopping.filter((i) => diffDays(todayIn(tz, i.createdAt), today) >= 5);
  if (stale.length) {
    const days = diffDays(todayIn(tz, stale[0].createdAt), today);
    out.push({ key: `shop:${stale.map((s) => s.id).sort().join(",").slice(0, 180)}`, kind: "shopping_stale", icon: "🛒", level: "warn", weight: 2,
      text: `Você colocou ${stale[0].name.toLowerCase()}${stale.length > 1 ? ` e mais ${stale.length - 1}` : ""} na lista de compras há ${days} dias.` });
  }

  for (const r of input.reminders) {
    if (r.date === today) out.push({ key: `rem:${r.id}`, kind: "reminder", icon: "🔔", level: "info", weight: 4, text: `${r.text}${r.time ? ` às ${r.time}` : ""}.` });
  }

  for (const d of input.docs ?? []) {
    if (!d.expiresAt) continue;
    const n = diffDays(today, d.expiresAt);
    if (n < 0 && n > -15) out.push({ key: `doc:${d.id}:late`, kind: "document_expired", icon: "📄", level: "bad", weight: 4, text: `${d.name} venceu em ${fmtBR(d.expiresAt)}.` });
    else if (n >= 0 && n <= 30) out.push({ key: `doc:${d.id}:${n <= 7 ? "7" : "30"}`, kind: "document_expiring", icon: "📄", level: "warn", weight: 3,
      text: `${d.name} vence ${n === 0 ? "hoje" : n === 1 ? "amanhã" : `em ${n} dias`}.` });
  }
  for (const w of input.warranties ?? []) {
    const n = diffDays(today, w.expiresAt);
    if (n >= 0 && n <= 30) out.push({ key: `war:${w.id}`, kind: "warranty_expiring", icon: "🧾", level: "warn", weight: 2,
      text: `A garantia do ${w.item.toLowerCase()} vence ${n === 0 ? "hoje" : `em ${n} dias`} (${fmtBR(w.expiresAt)}).` });
  }

  for (const d of input.deadlines ?? []) {
    const n = diffDays(today, d.dueDate);
    if (n > d.remindDaysBefore) continue;
    // avisa em marcos (início da janela, 7 dias, véspera, no dia, atrasado) — cada marco uma vez só
    const bucket = n < 0 ? "late" : n === 0 ? "0" : n === 1 ? "1" : n <= 7 ? "7" : "start";
    const when = n < 0 ? `venceu em ${fmtBR(d.dueDate)}` : n === 0 ? "vence hoje" : n === 1 ? "vence amanhã" : `vence em ${n} dias (${fmtBR(d.dueDate)})`;
    out.push({ key: `dl:${d.id}:${d.dueDate}:${bucket}`, kind: n < 0 ? "deadline_late" : "deadline_soon", icon: "📌",
      level: n <= 0 ? "bad" : n <= 7 ? "warn" : "info", weight: n <= 0 ? 6 : n <= 7 ? 4 : 2, text: `${d.name} ${when}.` });
  }

  return out.sort((a, b) => b.weight - a.weight);
}

/** Avisos do teste grátis sem cartão: na véspera do fim e no dia em que acaba. */
export function trialAlerts(today: string, endDay: string | null, ended: boolean, priceText: string, voucher = false): Alert[] {
  if (!endDay) return [];
  const what = voucher ? "Seu período grátis do voucher" : "Seu teste grátis";
  if (!ended && endDay === addDays(today, 1)) return [{ key: `trial:end1:${endDay}`, kind: "trial", icon: "🎁", level: "warn", weight: 7,
    text: `${what} acaba amanhã. Assine o Premium por ${priceText}/mês e a Nina continua cuidando do seu dinheiro.` }];
  if (ended && today <= addDays(endDay, 2)) return [{ key: `trial:ended:${endDay}`, kind: "trial", icon: "🔒", level: "bad", weight: 7,
    text: `${what} acabou. Seus dados continuam guardados: assine o Premium por ${priceText}/mês para a Nina voltar a cuidar do seu dinheiro.` }];
  return [];
}

/**
 * Pix do plano (mensal ou anual): avisa antes, no dia e depois de vencer, até o fim da carência.
 * Cada aviso sai uma vez por vencimento (a chave leva a data).
 */
export function pixAlerts(today: string, d: { planName: string; dueDate: string; daysLeft: number; valueText: string; yearly: boolean } | null, graceDays = 7): Alert[] {
  if (!d) return [];
  const what = `Pix do ${d.planName}${d.yearly ? " (anual)" : ""} de ${d.valueText}`;
  const limit = fmtShort(addDays(d.dueDate, graceDays));
  if (d.daysLeft >= 1 && d.daysLeft <= 3) return [{ key: `pix:soon:${d.dueDate}`, kind: "pix", icon: "⚡", level: "warn", weight: 8,
    text: `Seu ${what} vence ${d.daysLeft === 1 ? "amanhã" : `em ${fmtShort(d.dueDate)}`}. Toque para pagar e continue com tudo liberado.` }];
  if (d.daysLeft === 0) return [{ key: `pix:today:${d.dueDate}`, kind: "pix", icon: "⚡", level: "warn", weight: 9,
    text: `Seu ${what} vence hoje. Toque para pagar: leva menos de um minuto.` }];
  if (d.daysLeft <= -1 && d.daysLeft >= -4) return [{ key: `pix:late:${d.dueDate}`, kind: "pix", icon: "⚠️", level: "bad", weight: 9,
    text: `Seu ${what} venceu em ${fmtShort(d.dueDate)}. Você ainda tem até ${limit} para pagar sem perder nada.` }];
  if (d.daysLeft <= -5 && d.daysLeft >= -graceDays) return [{ key: `pix:last:${d.dueDate}`, kind: "pix", icon: "⚠️", level: "bad", weight: 9,
    text: `Últimos dias: pague o ${what} até ${limit} para a conta não voltar ao plano Grátis. Seus dados continuam guardados.` }];
  return [];
}
