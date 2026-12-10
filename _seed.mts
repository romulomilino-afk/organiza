import { eq } from "drizzle-orm";
import { getDb, schema } from "./src/db";
import { getAccess } from "./src/lib/access";
import { executeActions } from "./src/lib/nina/executor";
import { ActionSchema } from "./src/lib/nina/actions";
const db = getDb(); const id = process.argv[2]; const today = "2026-12-10";
const [u] = await db.select().from(schema.users).where(eq(schema.users.id, id));
await db.update(schema.users).set({ name: "Camila" }).where(eq(schema.users.id, id));
const acc = await getAccess(db, u);
const run = async (day: string, list: any[]) => {
  const r = await executeActions(db, acc, day, list.map((a) => ActionSchema.parse(a)));
  if ((r as any).errors?.length) console.log("ERR", JSON.stringify((r as any).errors));
};
// novembro (mês anterior)
const nov: any[] = [
  ["Mercado", 612.4, "mercado", "2026-11-03"], ["iFood", 89.9, "alimentacao", "2026-11-06"], ["Uber", 48.5, "transporte", "2026-11-08"],
  ["Gasolina", 220, "transporte", "2026-11-10"], ["Farmácia", 76.3, "saude", "2026-11-12"], ["Restaurante", 154, "alimentacao", "2026-11-15"],
  ["Mercado", 398.2, "mercado", "2026-11-18"], ["Roupa", 249.9, "compras", "2026-11-21"], ["iFood", 112.7, "alimentacao", "2026-11-24"], ["Cinema", 64, "lazer", "2026-11-27"],
].map(([d, a, c, dt]) => ({ type: "add_transaction", kind: "expense", amount: a, category: c, description: d, date: dt }));
await run("2026-11-28", [{ type: "add_transaction", kind: "income", amount: 4500, category: "salario", description: "Salário", date: "2026-11-05" }, ...nov]);
await run(today, [
  { type: "add_fixed", kind: "expense", name: "Aluguel", amount: 1400, day: 10, category: "moradia", auto: false },
  { type: "add_bill", name: "Luz", amount: 186.4, dueDay: 15, recurring: true },
  { type: "add_bill", name: "Internet", amount: 99.9, dueDay: 20, recurring: true },
  { type: "add_transaction", kind: "expense", amount: 487.3, category: "mercado", description: "Mercado", date: "2026-12-02" },
  { type: "add_transaction", kind: "expense", amount: 39.9, category: "transporte", description: "Uber", date: "2026-12-04" },
  { type: "add_transaction", kind: "expense", amount: 72, category: "alimentacao", description: "Pizza", date: "2026-12-06" },
  { type: "add_transaction", kind: "expense", amount: 180, category: "transporte", description: "Gasolina", date: "2026-12-08" },
  { type: "add_card", name: "Nubank", closingDay: 3, dueDay: 10 },
  { type: "add_card_purchase", card: "Nubank", description: "Geladeira", amount: 3600, installments: 10, date: "2026-11-20", category: "casa" },
  { type: "add_card_purchase", card: "Nubank", description: "Presente de Natal", amount: 189.9, installments: 1, date: "2026-12-07", category: "compras" },
  { type: "add_benefit_card", name: "VR", kind: "refeicao", monthly: 800, day: 1, balance: 512.4 },
  { type: "add_event", title: "Dentista", date: "2026-12-12", time: "15:00" },
  { type: "add_event", title: "Amigo secreto da firma", date: "2026-12-18", time: "19:30" },
  { type: "add_event", title: "Ceia de Natal na casa da mãe", date: "2026-12-24", time: "20:00" },
  { type: "add_task", title: "Comprar presente da Ana", due: "2026-12-15" },
  { type: "add_task", title: "Levar o carro na revisão", due: "2026-12-11" },
  { type: "add_reminder", text: "Pagar o IPVA", date: "2026-12-13", time: "09:00" },
  { type: "add_shopping", items: ["Arroz", "Leite", "Café", "Detergente", "Frutas"] },
  { type: "add_shopping_routine", item: "Ração do Thor", everyDays: 30 },
  { type: "add_subscription", name: "Netflix", amount: 44.9, cycle: "monthly", day: 18 },
  { type: "add_subscription", name: "Spotify", amount: 21.9, cycle: "monthly", day: 5 },
  { type: "add_warranty", item: "Geladeira", months: 12, purchaseDate: "2026-11-20" },
  { type: "add_document", name: "Nota fiscal da geladeira", category: "nota_fiscal" },
  { type: "add_deadline", name: "Seguro do carro", date: "2027-01-08", remindDaysBefore: 30, kind: "seguro", renewMonths: 12 },
  { type: "remember", fact: "O cachorro se chama Thor e come ração Premier" },
]);
console.log("ok"); process.exit(0);
