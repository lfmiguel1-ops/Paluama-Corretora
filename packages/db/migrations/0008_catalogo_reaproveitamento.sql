CREATE TABLE "answer_index" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"line_id" uuid,
	"scope_key" text NOT NULL,
	"question_norm" text NOT NULL,
	"question_embedding" vector(768),
	"fingerprint" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "source_page_links" DROP CONSTRAINT "source_page_links_status_check";--> statement-breakpoint
ALTER TABLE "document_versions" ADD COLUMN "pre_approved_by" uuid;--> statement-breakpoint
ALTER TABLE "document_versions" ADD COLUMN "pre_approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "insurance_lines" ADD COLUMN "keywords" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "source_page_links" ADD COLUMN "line_id" uuid;--> statement-breakpoint
ALTER TABLE "source_page_links" ADD COLUMN "product_name" text;--> statement-breakpoint
ALTER TABLE "source_page_links" ADD COLUMN "link_date" date;--> statement-breakpoint
ALTER TABLE "source_page_links" ADD COLUMN "link_date_end" date;--> statement-breakpoint
ALTER TABLE "source_page_links" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "reused_from_message_id" uuid;--> statement-breakpoint
ALTER TABLE "answer_index" ADD CONSTRAINT "answer_index_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_index" ADD CONSTRAINT "answer_index_line_id_insurance_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."insurance_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "answer_index_message_unique" ON "answer_index" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "answer_index_scope_idx" ON "answer_index" USING btree ("scope_key","question_norm");--> statement-breakpoint
CREATE INDEX "answer_index_line_idx" ON "answer_index" USING btree ("line_id","created_at");--> statement-breakpoint
CREATE INDEX "answer_index_embedding_idx" ON "answer_index" USING hnsw ("question_embedding" vector_cosine_ops);--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_pre_approved_by_users_id_fk" FOREIGN KEY ("pre_approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_page_links" ADD CONSTRAINT "source_page_links_line_id_insurance_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."insurance_lines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_page_links" ADD CONSTRAINT "source_page_links_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_page_links" ADD CONSTRAINT "source_page_links_status_check" CHECK ("source_page_links"."status" in ('disponivel','na_fila','importado','antigo','ignorado','erro','conhecido','novo'));