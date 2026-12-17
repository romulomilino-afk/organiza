"use client";
import { useActionState } from "react";
import { voucherAction, type VoucherState } from "@/actions/billing";

/** “Tenho um voucher”: digita o código e libera o Premium pelo tempo do voucher. */
export function VoucherForm({ initial = "", open = false }: { initial?: string; open?: boolean }) {
  const [state, action, pending] = useActionState<VoucherState, FormData>(voucherAction, undefined);
  if (state?.ok) return <p className="card mb-3 bg-accent-soft text-[15px]">✅ {state.ok}</p>;
  return (
    <details className="card mb-3" open={open || !!initial}>
      <summary className="cursor-pointer font-semibold">🎟️ Tenho um voucher</summary>
      <form action={action} className="mt-3 flex flex-col gap-2">
        <label htmlFor="voucher-code" className="text-[14px] text-ink-2">Digite o código que você recebeu</label>
        <div className="flex gap-2">
          <input id="voucher-code" name="code" defaultValue={initial} required autoCapitalize="characters" autoComplete="off" placeholder="Ex.: FUTE-AB12" className="field flex-1 uppercase" />
          <button type="submit" className="btn shrink-0" disabled={pending}>{pending ? "Ativando…" : "Ativar"}</button>
        </div>
        {state?.error && <p className="text-[14px] text-bad">{state.error}</p>}
      </form>
    </details>
  );
}
