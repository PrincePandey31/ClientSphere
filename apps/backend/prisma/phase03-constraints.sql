ALTER TABLE "User" ADD CONSTRAINT "User_email_normalized" CHECK (("email" IS NULL AND "emailNormalized" IS NULL) OR ("email" IS NOT NULL AND "emailNormalized" IS NOT NULL AND "emailNormalized" = lower(btrim("email")) AND length("emailNormalized") > 0));

ALTER TABLE "Lead" ADD CONSTRAINT "Lead_email_normalized" CHECK (("email" IS NULL AND "emailNormalized" IS NULL) OR ("email" IS NOT NULL AND "emailNormalized" IS NOT NULL AND "emailNormalized" = lower(btrim("email")) AND length("emailNormalized") > 0));

ALTER TABLE "Contact" ADD CONSTRAINT "Contact_email_normalized" CHECK (("email" IS NULL AND "emailNormalized" IS NULL) OR ("email" IS NOT NULL AND "emailNormalized" IS NOT NULL AND "emailNormalized" = lower(btrim("email")) AND length("emailNormalized") > 0));

ALTER TABLE "Company" ADD CONSTRAINT "Company_domain_normalized" CHECK (("domain" IS NULL AND "domainNormalized" IS NULL) OR ("domain" IS NOT NULL AND "domainNormalized" IS NOT NULL AND "domainNormalized" = lower(btrim("domain")) AND length("domainNormalized") > 0));

ALTER TABLE "Activity" ADD CONSTRAINT "Activity_target_count" CHECK (num_nonnulls("leadId", "contactId", "companyId", "opportunityId") = 1);

ALTER TABLE "Task" ADD CONSTRAINT "Task_target_count" CHECK (num_nonnulls("leadId", "contactId", "companyId", "opportunityId") <= 1);

ALTER TABLE "CustomFieldValue" ADD CONSTRAINT "CustomFieldValue_target_count" CHECK (num_nonnulls("leadId", "contactId", "companyId", "opportunityId") = 1);

ALTER TABLE "Lead" ADD CONSTRAINT "Lead_score_range" CHECK (score BETWEEN 0 AND 100);

ALTER TABLE "PipelineStage" ADD CONSTRAINT "PipelineStage_probability_range" CHECK (probability BETWEEN 0 AND 100 AND position >= 0 AND (kind <> 'WON' OR probability = 100) AND (kind <> 'LOST' OR probability = 0));

ALTER TABLE "Opportunity" ADD CONSTRAINT "Opportunity_amount_valid" CHECK (amount >= 0 AND currency ~ '^[A-Z]{3}$');

ALTER TABLE "CustomFieldValue" ADD CONSTRAINT "CustomFieldValue_kind_matches" CHECK (("entityKind" = 'LEAD' AND "leadId" IS NOT NULL) OR ("entityKind" = 'CONTACT' AND "contactId" IS NOT NULL) OR ("entityKind" = 'COMPANY' AND "companyId" IS NOT NULL) OR ("entityKind" = 'OPPORTUNITY' AND "opportunityId" IS NOT NULL));

ALTER TABLE "KnowledgeDocument" ADD CONSTRAINT "KnowledgeDocument_scope_valid" CHECK (("accessScope" = 'TEAM' AND "teamId" IS NOT NULL) OR ("accessScope" = 'ROLE' AND "teamId" IS NULL AND cardinality("allowedRoles") > 0) OR ("accessScope" = 'ORGANIZATION' AND "teamId" IS NULL));

ALTER TABLE "KnowledgeChunk" ADD CONSTRAINT "KnowledgeChunk_position_valid" CHECK (position >= 0 AND length(btrim(content)) > 0 AND (embedding IS NULL OR ("embeddingModel" IS NOT NULL AND "embeddingVersion" IS NOT NULL)));
