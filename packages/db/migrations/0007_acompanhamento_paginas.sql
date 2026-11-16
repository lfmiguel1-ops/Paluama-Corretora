CREATE TABLE "source_page_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"page_id" uuid NOT NULL,
	"url" text NOT NULL,
	"link_text" text DEFAULT '' NOT NULL,
	"status" text NOT NULL,
	"document_id" uuid,
	"version_id" uuid,
	"etag" text,
	"last_modified" text,
	"sha256" text,
	"error" text,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_at" timestamp with time zone,
	CONSTRAINT "source_page_links_status_check" CHECK ("source_page_links"."status" in ('conhecido','novo','importado','ignorado','erro'))
);
--> statement-breakpoint
CREATE TABLE "source_page_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"page_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"link_filter" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "source_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"insurer_id" uuid NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_status" text,
	"last_error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_pages_status_check" CHECK ("source_pages"."last_status" is null or "source_pages"."last_status" in ('ok','erro'))
);
--> statement-breakpoint
ALTER TABLE "source_page_links" ADD CONSTRAINT "source_page_links_page_id_source_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."source_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_page_links" ADD CONSTRAINT "source_page_links_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_page_links" ADD CONSTRAINT "source_page_links_version_id_document_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_page_rules" ADD CONSTRAINT "source_page_rules_page_id_source_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."source_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_page_rules" ADD CONSTRAINT "source_page_rules_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_page_rules" ADD CONSTRAINT "source_page_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_pages" ADD CONSTRAINT "source_pages_insurer_id_insurers_id_fk" FOREIGN KEY ("insurer_id") REFERENCES "public"."insurers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_pages" ADD CONSTRAINT "source_pages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "source_page_links_page_url_unique" ON "source_page_links" USING btree ("page_id","url");--> statement-breakpoint
CREATE INDEX "source_page_links_status_idx" ON "source_page_links" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "source_page_rules_page_document_unique" ON "source_page_rules" USING btree ("page_id","document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "source_pages_url_unique" ON "source_pages" USING btree ("url");