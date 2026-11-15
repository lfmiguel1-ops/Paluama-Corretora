CREATE TABLE "document_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"comment" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"chunk_index" integer NOT NULL,
	"page_start" integer NOT NULL,
	"page_end" integer NOT NULL,
	"section_title" text,
	"context_header" text NOT NULL,
	"content" text NOT NULL,
	"word_count" integer NOT NULL,
	"search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('portuguese', coalesce(section_title, '')), 'A') || to_tsvector('portuguese', content)) STORED
);
--> statement-breakpoint
CREATE TABLE "document_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"page_number" integer NOT NULL,
	"printed_page_label" text,
	"text" text DEFAULT '' NOT NULL,
	"extraction_method" text NOT NULL,
	"ocr_confidence" real,
	"char_count" integer DEFAULT 0 NOT NULL,
	"flags" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_processing_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"error" text,
	"log" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_products" (
	"document_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	CONSTRAINT "document_products_document_id_product_id_pk" PRIMARY KEY("document_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "document_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"version_label" text NOT NULL,
	"published_at" date,
	"valid_from" date,
	"valid_until" date,
	"source_type" text DEFAULT 'upload' NOT NULL,
	"source_url" text,
	"original_filename" text NOT NULL,
	"sha256" text NOT NULL,
	"file_size" bigint NOT NULL,
	"page_count" integer,
	"storage_key" text NOT NULL,
	"processing_status" text DEFAULT 'recebido' NOT NULL,
	"processing_error" text,
	"processing_attempts" integer DEFAULT 0 NOT NULL,
	"processing_started_at" timestamp with time zone,
	"processed_at" timestamp with time zone,
	"quality_status" text,
	"quality_summary" jsonb,
	"approval_status" text DEFAULT 'aguardando_revisao' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"validity_status" text DEFAULT 'nao_confirmada' NOT NULL,
	"notes" text,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_versions_processing_check" CHECK ("document_versions"."processing_status" in ('recebido','em_processamento','processado','erro')),
	CONSTRAINT "document_versions_approval_check" CHECK ("document_versions"."approval_status" in ('aguardando_revisao','aprovado','rejeitado')),
	CONSTRAINT "document_versions_validity_check" CHECK ("document_versions"."validity_status" in ('nao_confirmada','vigente','historico')),
	CONSTRAINT "document_versions_quality_check" CHECK ("document_versions"."quality_status" is null or "document_versions"."quality_status" in ('apto','apto_com_ressalvas','falha_critica')),
	CONSTRAINT "document_versions_source_check" CHECK ("document_versions"."source_type" in ('upload','url')),
	CONSTRAINT "document_versions_validity_dates_check" CHECK ("document_versions"."valid_from" is null or "document_versions"."valid_until" is null or "document_versions"."valid_from" <= "document_versions"."valid_until")
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"insurer_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"modality_id" uuid,
	"document_type" text NOT NULL,
	"title" text NOT NULL,
	"code" text,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_type_check" CHECK ("documents"."document_type" in ('condicoes_gerais','condicoes_especiais','condicoes_particulares','manual_tecnico','clausula_adicional','endosso_padronizado','tabela_coberturas','complementar'))
);
--> statement-breakpoint
CREATE TABLE "insurance_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insurance_modalities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"line_id" uuid NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insurance_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"insurer_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"modality_id" uuid,
	"name" text NOT NULL,
	"code" text,
	"active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insurers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"legal_name" text,
	"susep_code" text,
	"website" text,
	"active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "document_approvals" ADD CONSTRAINT "document_approvals_version_id_document_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_approvals" ADD CONSTRAINT "document_approvals_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_version_id_document_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_pages" ADD CONSTRAINT "document_pages_version_id_document_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_processing_jobs" ADD CONSTRAINT "document_processing_jobs_version_id_document_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_products" ADD CONSTRAINT "document_products_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_products" ADD CONSTRAINT "document_products_product_id_insurance_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."insurance_products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_insurer_id_insurers_id_fk" FOREIGN KEY ("insurer_id") REFERENCES "public"."insurers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_line_id_insurance_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."insurance_lines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_modality_id_insurance_modalities_id_fk" FOREIGN KEY ("modality_id") REFERENCES "public"."insurance_modalities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_modalities" ADD CONSTRAINT "insurance_modalities_line_id_insurance_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."insurance_lines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_products" ADD CONSTRAINT "insurance_products_insurer_id_insurers_id_fk" FOREIGN KEY ("insurer_id") REFERENCES "public"."insurers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_products" ADD CONSTRAINT "insurance_products_line_id_insurance_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."insurance_lines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insurance_products" ADD CONSTRAINT "insurance_products_modality_id_insurance_modalities_id_fk" FOREIGN KEY ("modality_id") REFERENCES "public"."insurance_modalities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_approvals_version_idx" ON "document_approvals" USING btree ("version_id","decided_at");--> statement-breakpoint
CREATE UNIQUE INDEX "document_chunks_version_index_unique" ON "document_chunks" USING btree ("version_id","chunk_index");--> statement-breakpoint
CREATE INDEX "document_chunks_search_idx" ON "document_chunks" USING gin ("search_vector");--> statement-breakpoint
CREATE UNIQUE INDEX "document_pages_version_page_unique" ON "document_pages" USING btree ("version_id","page_number");--> statement-breakpoint
CREATE INDEX "document_processing_jobs_version_idx" ON "document_processing_jobs" USING btree ("version_id","started_at");--> statement-breakpoint
CREATE INDEX "document_products_product_idx" ON "document_products" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_versions_sha256_unique" ON "document_versions" USING btree ("sha256");--> statement-breakpoint
CREATE INDEX "document_versions_document_idx" ON "document_versions" USING btree ("document_id","created_at");--> statement-breakpoint
CREATE INDEX "document_versions_processing_idx" ON "document_versions" USING btree ("processing_status");--> statement-breakpoint
CREATE INDEX "documents_insurer_line_idx" ON "documents" USING btree ("insurer_id","line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "insurance_lines_name_unique" ON "insurance_lines" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "insurance_modalities_line_name_unique" ON "insurance_modalities" USING btree ("line_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "insurance_products_unique" ON "insurance_products" USING btree ("insurer_id","line_id",lower("name"));--> statement-breakpoint
CREATE INDEX "insurance_products_line_idx" ON "insurance_products" USING btree ("line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "insurers_name_unique" ON "insurers" USING btree (lower("name"));