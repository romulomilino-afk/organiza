/**
 * Vouchers: um código libera o Premium por N dias, sem cartão (ex.: prêmio de torneio).
 * O tempo grátis usa o mesmo mecanismo do teste grátis (users.trial_ends_at), marcado com o voucher.
 */
import { and, eq, lt, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { users, voucherRedemptions, vouchers, type User } from "@/db/schema";
import { todayIn } from "./dates";
import { AppError } from "./errors";
import { log } from "./logger";

export function normalizeVoucher(raw: string): string {
  return raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9-]/g, "");
}

/** Gera um código fácil de ditar: PREFIXO-XXXX, sem letras que confundem (O/0, I/1). */
export function newVoucherCode(prefix: string): string {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return `${normalizeVoucher(prefix)}-${[...bytes].map((b) => abc[b % abc.length]).join("")}`;
}

export async function redeemVoucher(db: DB, user: User, raw: string, now = new Date()): Promise<{ until: Date; days: number }> {
  const code = normalizeVoucher(raw);
  if (code.length < 4) throw new AppError(400, "Digite o código do voucher.", "voucher_empty");
  const [v] = await db.select().from(vouchers).where(eq(vouchers.code, code)).limit(1);
  if (!v) throw new AppError(404, "Não encontrei esse código. Confira as letras e os números.", "voucher_not_found");
  const [mine] = await db.select().from(voucherRedemptions).where(and(eq(voucherRedemptions.code, code), eq(voucherRedemptions.userId, user.id))).limit(1);
  if (mine) return { until: mine.until, days: v.days }; // já usou: não soma de novo
  if (v.expiresOn && v.expiresOn < todayIn(user.timezone, now)) throw new AppError(410, "Esse voucher já venceu.", "voucher_expired");
  if (user.plan !== "FREE") throw new AppError(409, "Sua conta já tem um plano pago. Fale com a gente pelo Instagram @meuorganiza_ que resolvemos.", "voucher_paid_plan");

  // reserva um uso de forma atômica (dois cadastros ao mesmo tempo não passam do limite)
  const [ok] = await db.update(vouchers).set({ uses: sql`${vouchers.uses} + 1` })
    .where(and(eq(vouchers.code, code), lt(vouchers.uses, vouchers.maxUses))).returning({ code: vouchers.code });
  if (!ok) throw new AppError(409, "Esse voucher já foi usado.", "voucher_used");

  // começa agora ou no fim do teste que ainda está rodando (o que vier depois)
  const start = user.trialEndsAt && user.trialEndsAt > now ? user.trialEndsAt : now;
  const until = new Date(start.getTime() + v.days * 86_400_000);
  await db.update(users).set({ trialEndsAt: until, voucherCode: code }).where(eq(users.id, user.id));
  await db.insert(voucherRedemptions).values({ code, userId: user.id, until });
  user.trialEndsAt = until; user.voucherCode = code;
  log.info("voucher.redeemed", { userId: user.id, code, days: v.days });
  return { until, days: v.days };
}
