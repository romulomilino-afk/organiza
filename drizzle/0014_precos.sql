-- Comparação de preços: CEP para o frete, mensagem "pendente" e histórico de pesquisas.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "cep" text;
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "pending" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "price_searches" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "message_id" text NOT NULL REFERENCES "messages"("id") ON DELETE CASCADE,
  "query" text NOT NULL,
  "uf" text,
  "finance" boolean DEFAULT false NOT NULL,
  "status" text DEFAULT 'PENDING' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "price_searches_user_idx" ON "price_searches" ("user_id","created_at");
