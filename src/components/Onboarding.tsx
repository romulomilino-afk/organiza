"use client";
import { useState, useTransition } from "react";
import { setupFirstMonthAction } from "@/actions/items";
import { IconCheck } from "./icons";

/**
 * Primeiro uso guiado: em 1 minuto a pessoa responde 3 perguntas com botões e cai no mês já montado.
 * Tudo é opcional: dá para pular qualquer passo.
 */
const SALARIES = [1500, 2000, 2500, 3000, 4000, 5000];
const DAYS = [1, 5, 10, 15, 20, 25, 30];
const BILLS = [
  { key: "aluguel", emoji: "🏠", name: "Aluguel", day: 10, hint: 800 },
  { key: "luz", emoji: "💡", name: "Conta de luz", day: 15, hint: 150 },
  { key: "agua", emoji: "💧", name: "Conta de água", day: 20, hint: 80 },
  { key: "internet", emoji: "🌐", name: "Internet", day: 20, hint: 100 },
  { key: "celular", emoji: "📱", name: "Celular", day: 10, hint: 50 },
  { key: "condominio", emoji: "🏢", name: "Condomínio", day: 10, hint: 400 },
  { key: "academia", emoji: "🏋️", name: "Academia", day: 5, hint: 90 },
  { key: "escola", emoji: "🎓", name: "Escola ou faculdade", day: 10, hint: 500 },
  { key: "carro", emoji: "🚗", name: "Parcela do carro", day: 15, hint: 700 },
] as const;
const SPENDS = [
  { key: "cafe", emoji: "☕", name: "Café", value: 8, category: "alimentacao" },
  { key: "almoco", emoji: "🍽️", name: "Almoço", value: 30, category: "alimentacao" },
  { key: "mercado", emoji: "🛒", name: "Mercado", value: 100, category: "alimentacao" },
  { key: "uber", emoji: "🚗", name: "Uber", value: 20, category: "transporte" },
  { key: "gasolina", emoji: "⛽", name: "Gasolina", value: 100, category: "transporte" },
  { key: "delivery", emoji: "🍕", name: "Delivery", value: 50, category: "alimentacao" },
] as const;

const fmt = (n: number) => n.toLocaleString("pt-BR");
const num = (v: string) => { const n = Number(v.replace(/\./g, "").replace(",", ".")); return Number.isFinite(n) && n > 0 ? n : null; };

function Chip({ on, onClick, children, className = "" }: { on: boolean; onClick: () => void; children: React.ReactNode; className?: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`rounded-2xl border px-3 py-3 text-[16px] font-semibold transition ${on ? "border-accent bg-accent-soft text-ink" : "border-line bg-surface text-ink-2"} ${className}`}>
      {children}
    </button>
  );
}

export function Onboarding({ initialName }: { initialName: string }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState(initialName);
  const [currency, setCurrency] = useState<"BRL" | "USD" | "EUR">("BRL");
  const [salary, setSalary] = useState<string>("");
  const [salaryDay, setSalaryDay] = useState<number>(5);
  const [bills, setBills] = useState<Record<string, { amount: string; day: number }>>({});
  const [spends, setSpends] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  const toggleBill = (b: (typeof BILLS)[number]) => setBills((cur) => {
    const n = { ...cur }; if (n[b.key]) delete n[b.key]; else n[b.key] = { amount: "", day: b.day }; return n;
  });
  const toggleSpend = (s: (typeof SPENDS)[number]) => setSpends((cur) => {
    const n = { ...cur }; if (n[s.key] !== undefined) delete n[s.key]; else n[s.key] = String(s.value); return n;
  });

  const finish = () => start(async () => {
    setError("");
    try {
      await setupFirstMonthAction({
        name: name.trim(), currency,
        salary: num(salary) ? { amount: num(salary)!, day: salaryDay } : null,
        bills: BILLS.filter((b) => bills[b.key]).map((b) => ({ name: b.name, amount: num(bills[b.key].amount), day: bills[b.key].day })),
        spends: SPENDS.filter((s) => spends[s.key] !== undefined && num(spends[s.key])).map((s) => ({ description: s.name, amount: num(spends[s.key])!, category: s.category })),
      });
      window.location.href = "/financeiro?bemvindo=1";
    } catch {
      setError("Não consegui salvar agora. Tente de novo em instantes.");
    }
  });

  const dots = (
    <div className="flex items-center justify-between">
      <div className="flex gap-1.5" aria-label={`Passo ${step} de 4`}>
        {[1, 2, 3, 4].map((i) => <i key={i} className={`h-1.5 w-8 rounded ${i <= step ? "bg-accent" : "bg-line"}`} />)}
      </div>
      <span className="text-[13px] font-semibold text-ink-3">{step} de 4</span>
    </div>
  );
  const next = (label = "Continuar", disabled = false) => (
    <button className="btn rounded-2xl py-4 text-[17px]" disabled={disabled} onClick={() => setStep(step + 1)}>{label}</button>
  );
  const skip = (label: string, clear: () => void) => (
    <button type="button" className="text-center text-[15px] font-semibold text-ink-3 underline-offset-2 hover:underline" onClick={() => { clear(); setStep(step + 1); }}>{label}</button>
  );

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-4 py-10">
      {step === 0 && (<>
        <div className="flex items-center gap-2 font-display text-[15px] font-bold tracking-wide text-accent">
          <span className="relative inline-block h-[22px] w-[22px] rounded-[7px] bg-accent after:absolute after:inset-[6px] after:rounded-full after:bg-glow" />Meu Organiza
        </div>
        <h1 className="text-[40px] font-bold leading-[1.05]">Vamos organizar o seu mês?</h1>
        <p className="max-w-[34ch] text-lg text-ink-2">Responda 3 perguntas rápidas e veja, em 1 minuto, quanto entra, quanto sai e quanto ainda dá pra gastar.</p>
        <div className="rounded-2xl border border-accent/30 bg-accent-soft px-4 py-3 text-[15px]">
          🎁 <b>Você ganhou 7 dias de Premium grátis</b>, com tudo liberado. <span className="text-ink-2">Sem cartão e sem compromisso.</span>
        </div>
        <button className="btn rounded-2xl py-4 text-[17px]" onClick={() => setStep(1)}>Começar</button>
      </>)}

      {step === 1 && (<>
        {dots}
        <h1 className="text-[32px] font-bold leading-tight">Como posso te chamar?</h1>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Seu nome" autoComplete="given-name"
          className="field rounded-2xl px-5 py-4 text-xl" onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) setStep(2); }} />
        <details className="text-[14px] text-ink-3">
          <summary className="cursor-pointer">Moeda: {currency === "BRL" ? "Real (R$)" : currency === "USD" ? "Dólar" : "Euro"}</summary>
          <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Moeda">
            {([["BRL", "🇧🇷", "Real"], ["USD", "🇺🇸", "Dólar"], ["EUR", "🇪🇺", "Euro"]] as const).map(([k, f, n]) => (
              <button key={k} type="button" role="radio" aria-checked={currency === k} onClick={() => setCurrency(k)}
                className={`rounded-2xl border px-2 py-2 text-center ${currency === k ? "border-accent bg-accent-soft font-semibold" : "border-line"}`}>
                <span className="block text-xl">{f}</span><span className="text-sm">{n}</span>
              </button>
            ))}
          </div>
        </details>
        {next("Continuar", !name.trim())}
      </>)}

      {step === 2 && (<>
        {dots}
        <h1 className="text-[30px] font-bold leading-tight">Quanto você recebe por mês?</h1>
        <p className="-mt-2 text-[15px] text-ink-2">Salário, aposentadoria ou o que costuma entrar. Pode ser um valor aproximado.</p>
        <div className="grid grid-cols-3 gap-2">
          {SALARIES.map((v) => <Chip key={v} on={num(salary) === v} onClick={() => setSalary(String(v))}>R$ {fmt(v)}</Chip>)}
        </div>
        <label className="flex items-center gap-2 rounded-2xl border border-line bg-surface px-4 py-3 text-lg">
          <span className="text-ink-3">R$</span>
          <input inputMode="decimal" value={salary} onChange={(e) => setSalary(e.target.value.replace(/[^\d.,]/g, ""))} placeholder="Outro valor" className="w-full bg-transparent outline-none" aria-label="Valor que você recebe" />
        </label>
        <p className="text-[15px] font-semibold text-ink-2">Em que dia cai?</p>
        <div className="flex flex-wrap gap-2">
          {DAYS.map((d) => <Chip key={d} on={salaryDay === d} onClick={() => setSalaryDay(d)} className="min-w-[3.2rem]">{d}</Chip>)}
        </div>
        {next("Continuar", !num(salary))}
        {skip("Não tenho renda fixa", () => setSalary(""))}
      </>)}

      {step === 3 && (<>
        {dots}
        <h1 className="text-[30px] font-bold leading-tight">Quais contas você paga todo mês?</h1>
        <p className="-mt-2 text-[15px] text-ink-2">Toque nas suas. A Nina te avisa antes de cada uma vencer.</p>
        <div className="grid grid-cols-2 gap-2">
          {BILLS.map((b) => (
            <Chip key={b.key} on={!!bills[b.key]} onClick={() => toggleBill(b)} className="flex items-center gap-2 text-left">
              <span className="text-xl">{b.emoji}</span><span className="leading-tight">{b.name}</span>
              {bills[b.key] && <IconCheck className="ml-auto h-4 w-4 flex-none text-accent" />}
            </Chip>
          ))}
        </div>
        {BILLS.filter((b) => bills[b.key]).length > 0 && (
          <div className="flex flex-col gap-2 rounded-2xl bg-surface-2 p-3">
            <p className="text-[13px] font-semibold text-ink-3">Quanto e em que dia vence? (pode deixar o valor em branco)</p>
            {BILLS.filter((b) => bills[b.key]).map((b) => (
              <div key={b.key} className="flex items-center gap-2">
                <span className="w-[42%] truncate text-[15px] font-semibold">{b.emoji} {b.name}</span>
                <label className="flex flex-1 items-center gap-1 rounded-xl border border-line bg-surface px-2 py-2">
                  <span className="text-[13px] text-ink-3">R$</span>
                  <input inputMode="decimal" value={bills[b.key].amount} placeholder={fmt(b.hint)} aria-label={`Valor de ${b.name}`}
                    onChange={(e) => setBills((c) => ({ ...c, [b.key]: { ...c[b.key], amount: e.target.value.replace(/[^\d.,]/g, "") } }))} className="w-full bg-transparent text-[15px] outline-none" />
                </label>
                <label className="flex w-[5.2rem] items-center gap-1 rounded-xl border border-line bg-surface px-2 py-2">
                  <span className="text-[13px] text-ink-3">dia</span>
                  <input inputMode="numeric" value={bills[b.key].day} aria-label={`Dia que vence ${b.name}`}
                    onChange={(e) => { const d = Math.min(31, Math.max(1, Number(e.target.value.replace(/\D/g, "")) || 1)); setBills((c) => ({ ...c, [b.key]: { ...c[b.key], day: d } })); }} className="w-full bg-transparent text-[15px] outline-none" />
                </label>
              </div>
            ))}
          </div>
        )}
        {next(Object.keys(bills).length ? "Continuar" : "Não tenho contas fixas")}
      </>)}

      {step === 4 && (<>
        {dots}
        <h1 className="text-[30px] font-bold leading-tight">Já gastou alguma coisa hoje?</h1>
        <p className="-mt-2 text-[15px] text-ink-2">Toque e ajuste o valor. Daqui pra frente, é só contar para a Nina.</p>
        <div className="grid grid-cols-2 gap-2">
          {SPENDS.map((s) => {
            const on = spends[s.key] !== undefined;
            return (
              <div key={s.key} className={`flex flex-col gap-1 rounded-2xl border px-3 py-2.5 ${on ? "border-accent bg-accent-soft" : "border-line bg-surface"}`}>
                <button type="button" aria-pressed={on} onClick={() => toggleSpend(s)} className="flex items-center gap-2 text-left text-[16px] font-semibold">
                  <span className="text-xl">{s.emoji}</span>{s.name}{on && <IconCheck className="ml-auto h-4 w-4 text-accent" />}
                </button>
                {on && (
                  <label className="flex items-center gap-1 rounded-xl border border-line bg-surface px-2 py-1.5">
                    <span className="text-[13px] text-ink-3">R$</span>
                    <input inputMode="decimal" value={spends[s.key]} aria-label={`Valor de ${s.name}`}
                      onChange={(e) => setSpends((c) => ({ ...c, [s.key]: e.target.value.replace(/[^\d.,]/g, "") }))} className="w-full bg-transparent text-[15px] outline-none" />
                  </label>
                )}
              </div>
            );
          })}
        </div>
        {error && <p role="alert" className="rounded-xl bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p>}
        <button className="btn rounded-2xl py-4 text-[17px]" disabled={pending} onClick={finish}>{pending ? "Montando o seu mês…" : "Ver o meu mês 🎉"}</button>
        {!Object.keys(spends).length && <p className="text-center text-[14px] text-ink-3">Ainda não gastou nada hoje? Tudo bem, é só tocar em “Ver o meu mês”.</p>}
      </>)}
    </main>
  );
}
