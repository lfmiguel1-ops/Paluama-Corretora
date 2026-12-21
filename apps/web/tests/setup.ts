import { sql } from "drizzle-orm";
import { afterAll, beforeEach } from "vitest";
import { getDb, getPool } from "@paluama/db";
import { stopBoss } from "@paluama/core/queue";
import { setEmailSinkForTests, type OutgoingEmail } from "@/lib/server/email";

/** E-mails "enviados" durante o teste atual. */
export const sentEmails: OutgoingEmail[] = [];

beforeEach(async () => {
  sentEmails.length = 0;
  setEmailSinkForTests((mail) => {
    sentEmails.push(mail);
  });
  await getDb().execute(sql`
    TRUNCATE users, sessions, accounts, verifications, rate_limits,
             user_invitations, login_attempts, audit_logs, system_settings,
             insurers, insurance_lines, insurance_modalities, insurance_products, documents,
             document_products, document_versions, document_pages, document_chunks,
             document_processing_jobs, document_approvals, glossary_terms, conversations, messages,
             message_sources, answer_feedback, ai_usage_logs, shared_answers,
             email_delivery_logs, document_sources, source_pages, source_page_rules, source_page_links, answer_index
    RESTART IDENTITY CASCADE
  `);
});

afterAll(async () => {
  await stopBoss();
  await getPool().end();
});
