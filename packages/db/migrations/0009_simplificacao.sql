ALTER TABLE "insurers" ADD COLUMN "domains" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "source_pages" ADD COLUMN "line_id" uuid;--> statement-breakpoint
ALTER TABLE "source_pages" ADD CONSTRAINT "source_pages_line_id_insurance_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."insurance_lines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Sites das seguradoras que já têm páginas cadastradas (trava contra misturar seguradoras).
UPDATE "insurers" i SET "domains" = coalesce((
  SELECT array_agg(DISTINCT regexp_replace(lower(substring(p."url" from '^https?://([^/:?#]+)')), '^www\.', ''))
  FROM "source_pages" p WHERE p."insurer_id" = i."id"
), '{}'::text[]);
