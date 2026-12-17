-- Vouchers: liberam o Premium por um tempo, sem cartão.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "voucher_code" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "vouchers" (
  "code" text PRIMARY KEY NOT NULL,
  "days" integer NOT NULL,
  "max_uses" integer DEFAULT 1 NOT NULL,
  "uses" integer DEFAULT 0 NOT NULL,
  "expires_on" date,
  "note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "voucher_redemptions" (
  "id" text PRIMARY KEY NOT NULL,
  "code" text NOT NULL REFERENCES "vouchers"("code"),
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "until" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "voucher_redemptions_once" ON "voucher_redemptions" ("code","user_id");
