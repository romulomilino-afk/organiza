/** Tipos compartilhados entre servidor e interface (sem dependências de servidor). */
export type Card = { icon: string; title: string; lines: string[]; link?: { href: string; label: string } };

export type ChatMessage = {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  cards: Card[];
  suggestion: { text: string; yes: string; no: string } | null;
  pending?: boolean; // a Nina ainda está preparando esta resposta (o app consulta de novo)
  createdAt: string;
};

export type ChatResponse = { user: ChatMessage; assistant: ChatMessage; mode: "ai" | "rules" };
export type SuggestionResponse = { followUp: string | null; messages: ChatMessage[] };
