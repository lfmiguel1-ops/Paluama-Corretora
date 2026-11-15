CREATE TABLE "document_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"url" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_status" text,
	"last_error" text,
	"last_remote_sha256" text,
	"change_detected_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_sources_status_check" CHECK ("document_sources"."last_status" is null or "document_sources"."last_status" in ('igual','alterado','erro'))
);
--> statement-breakpoint
ALTER TABLE "document_versions" ADD COLUMN "source_final_url" text;--> statement-breakpoint
ALTER TABLE "document_versions" ADD COLUMN "source_captured_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "document_sources" ADD CONSTRAINT "document_sources_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_sources" ADD CONSTRAINT "document_sources_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "document_sources_document_url_unique" ON "document_sources" USING btree ("document_id","url");