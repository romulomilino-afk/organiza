/**
 * Pesquisa de preços na web com o Claude (ferramenta de busca do próprio Claude).
 * Leva de 20 a 60 segundos, por isso roda em segundo plano (ver prices.ts).
 * Privacidade: só o pedido e o estado (UF) vão para a pesquisa; nunca o CEP completo, nome ou e-mail.
 */
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { log } from "./logger";

const reais = z.coerce.number().positive().max(1_000_000);

export const OfferSchema = z.object({
  loja: z.string().trim().min(1).max(60),
  descricao: z.string().trim().max(160).nullish(),
  url: z.string().trim().url().max(2000).refine((u) => u.startsWith("https://"), "link precisa ser https"),
  itens: z.array(z.object({ nome: z.string().trim().min(1).max(120), preco: reais })).max(6).nullish().transform((v) => v ?? []),
  total: reais,
  frete: z.coerce.number().min(0).max(10_000).nullish(),
  frete_info: z.string().trim().max(120).nullish(),
  parcelamento: z.string().trim().max(80).nullish(),
});
export type Offer = z.infer<typeof OfferSchema>;

export type PriceResult = {
  produto: string;
  kit: string[];
  offers: Offer[];
  observacao: string | null;
};

/** Saída do modelo: ofertas inválidas são descartadas uma a uma, sem perder a pesquisa inteira. */
export function parsePriceResult(raw: unknown, seenHosts?: Set<string>): PriceResult {
  const base = z.object({
    produto: z.string().trim().min(1).max(120),
    itens_do_kit: z.array(z.string().trim().min(1).max(120)).max(8).nullish(),
    ofertas: z.array(z.unknown()).max(10).default([]),
    observacao: z.string().trim().max(300).nullish(),
  }).parse(raw);
  const offers: Offer[] = [];
  for (const o of base.ofertas) {
    const r = OfferSchema.safeParse(o);
    if (!r.success) continue;
    // nunca mostra link inventado: o site precisa ter aparecido nos resultados da busca
    if (seenHosts && !seenHosts.has(host(r.data.url))) continue;
    offers.push(r.data);
  }
  return { produto: base.produto, kit: base.itens_do_kit ?? [], offers: offers.slice(0, 5), observacao: base.observacao ?? null };
}

export function host(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; }
}

const RESULT_TOOL = {
  name: "resultado_precos",
  description: "Entrega a comparação de preços encontrada nas buscas.",
  input_schema: {
    type: "object" as const,
    properties: {
      produto: { type: "string", description: "O que foi comparado, curto (ex.: “PS5 com 2 controles e jogo para dois”)." },
      itens_do_kit: { type: "array", items: { type: "string" }, description: "Itens que formam o pedido (ex.: console, 2º controle, jogo)." },
      ofertas: {
        type: "array",
        description: "Até 5 ofertas, da mais barata para a mais cara (total + frete).",
        items: {
          type: "object",
          properties: {
            loja: { type: "string" },
            descricao: { type: "string", description: "O que vem nessa oferta (ex.: “kit pronto” ou “itens comprados separados”)." },
            url: { type: "string", description: "Link exato de uma página que apareceu nos resultados da busca." },
            itens: { type: "array", items: { type: "object", properties: { nome: { type: "string" }, preco: { type: "number" } }, required: ["nome", "preco"] } },
            total: { type: "number", description: "Total em reais sem o frete." },
            frete: { type: ["number", "null"], description: "Frete em reais (0 = grátis). null se a página não informar." },
            frete_info: { type: ["string", "null"] },
            parcelamento: { type: ["string", "null"], description: "Ex.: “10x de R$ 379,90 sem juros”." },
          },
          required: ["loja", "url", "total"],
        },
      },
      observacao: { type: ["string", "null"], description: "Um aviso útil e curto, se houver (ex.: promoção que acaba hoje)." },
    },
    required: ["produto", "ofertas"],
  },
};

const UF_NAME: Record<string, string> = {
  AC: "Acre", AL: "Alagoas", AP: "Amapá", AM: "Amazonas", BA: "Bahia", CE: "Ceará", DF: "Distrito Federal", ES: "Espírito Santo",
  GO: "Goiás", MA: "Maranhão", MT: "Mato Grosso", MS: "Mato Grosso do Sul", MG: "Minas Gerais", PA: "Pará", PB: "Paraíba",
  PR: "Paraná", PE: "Pernambuco", PI: "Piauí", RJ: "Rio de Janeiro", RN: "Rio Grande do Norte", RS: "Rio Grande do Sul",
  RO: "Rondônia", RR: "Roraima", SC: "Santa Catarina", SP: "São Paulo", SE: "Sergipe", TO: "Tocantins",
};

function systemPrompt(uf: string | null, today: string) {
  const where = uf ? `A pessoa mora em ${UF_NAME[uf] ?? uf} (${uf}).` : "Não sabemos onde a pessoa mora.";
  return `Você é o módulo de pesquisa de preços da Nina, assistente do app Meu Organiza. Hoje é ${today}.
Tarefa: encontrar o melhor preço, em lojas brasileiras confiáveis, para o que a pessoa quer comprar.

Como fazer:
- Entenda o pedido e monte o "kit" (ex.: “PS5 para jogar a dois, com 2 controles e um jogo para dois” = console + 2º controle DualSense + um jogo cooperativo popular).
- Compare kit pronto (bundle) e itens comprados separados, quando fizer sentido.
- Pesquise em lojas como Amazon, Mercado Livre, Magazine Luiza, Kabum, Casas Bahia, Americanas, Carrefour, Fast Shop e lojas oficiais. Faça no máximo 4 buscas.
- Use SOMENTE preços e links que apareceram nos resultados. Nunca invente preço, loja ou link. Preço em reais, à vista (Pix/boleto, se a página mostrar).
- Frete: ${where} Informe o frete só se a página disser (ex.: “frete grátis”, valor para a região). Se não disser, frete = null e frete_info = "calcular no site com o CEP".
- Prefira produto novo, de vendedor bem avaliado ou loja oficial. Ignore anúncios suspeitos (preço muito abaixo do normal).
- Até 5 ofertas, da mais barata para a mais cara (total + frete).
No final, SEMPRE chame a ferramenta "${RESULT_TOOL.name}". Não escreva a resposta em texto.`;
}

export type SearchFn = (query: string, opts: { uf: string | null; today: string; timezone: string }) => Promise<PriceResult>;

/** Busca real. Usa o modelo mais esperto (NINA_PRICE_MODEL troca). */
export const searchPricesWeb: SearchFn = async (query, { uf, today, timezone }) => {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 120_000 });
  const model = process.env.NINA_PRICE_MODEL?.trim() || "claude-sonnet-5-5";
  const tools = [
    {
      type: "web_search_20250305" as const, name: "web_search" as const, max_uses: 4,
      user_location: { type: "approximate" as const, country: "BR", region: uf ? UF_NAME[uf] : undefined, timezone },
    },
    RESULT_TOOL,
  ];
  const msgs: Anthropic.MessageParam[] = [{ role: "user", content: `Pedido da pessoa: ${query}` }];
  const seen = new Set<string>();
  const started = Date.now();
  for (let turn = 0; turn < 5; turn++) {
    const res = await client.messages.create({ model, max_tokens: 3000, system: systemPrompt(uf, today), tools, tool_choice: { type: "auto" }, messages: msgs });
    for (const b of res.content) {
      if (b.type === "web_search_tool_result" && Array.isArray(b.content)) for (const r of b.content) if (r.type === "web_search_result") seen.add(host(r.url));
    }
    const call = res.content.find((b) => b.type === "tool_use" && b.name === RESULT_TOOL.name);
    if (call && call.type === "tool_use") {
      log.info("prices.search", { model, ms: Date.now() - started, searches: res.usage.server_tool_use?.web_search_requests ?? 0, input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens });
      return parsePriceResult(call.input, seen);
    }
    msgs.push({ role: "assistant", content: res.content });
    // pause_turn: a busca continua de onde parou; fim sem a ferramenta: pede o resultado
    if (res.stop_reason !== "pause_turn") msgs.push({ role: "user", content: `Agora chame a ferramenta "${RESULT_TOOL.name}" com o que você encontrou.` });
  }
  throw new Error("pesquisa de preços sem resultado");
};
