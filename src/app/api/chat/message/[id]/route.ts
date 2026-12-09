import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { messages } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { AppError, route } from "@/lib/errors";
import { toChatMessage } from "@/lib/nina";
import { expireStalePriceSearch } from "@/lib/prices";

export const dynamic = "force-dynamic";

/** Uma mensagem da Nina: o app consulta enquanto ela está “pendente” (ex.: pesquisa de preços). */
export const GET = route("chat.message", async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const db = getDb();
  const find = () => db.select().from(messages).where(and(eq(messages.id, id), eq(messages.userId, user.id))).limit(1);
  let [m] = await find();
  if (!m) throw new AppError(404, "Mensagem não encontrada.", "not_found");
  if (m.pending && await expireStalePriceSearch(db, m.id)) [m] = await find();
  return NextResponse.json(toChatMessage(m));
});
