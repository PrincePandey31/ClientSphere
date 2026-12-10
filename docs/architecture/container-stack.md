# ClientSphere container architecture

```mermaid
flowchart LR
  Browser --> Gateway[Nginx :8091]
  Gateway --> UI[Next.js :3010]
  Gateway --> API[Express :5010]
  API --> PG[(PostgreSQL + pgvector)]
  API --> Redis[(Redis)]
  API --> Python[FastAPI :8010]
  Worker[Automation worker] --> PG
  Worker --> Redis
  Migrate[One-shot Prisma migrate deploy] --> PG
```

The gateway is the sole host-published service and binds loopback. Data services are on an internal Docker network. The API owns CRM data; Python processes authorized snapshots, imports and assistant inputs. The frontend API base is empty at build time so `/api/v1` uses the gateway origin. Migration runs before API/worker startup. The worker writes a heartbeat after successful dispatch polling; this does not prove every job succeeded. The stack uses separate named volumes, not the development database.

```mermaid
erDiagram
  Organization ||--o{ User : contains
  Organization ||--o{ Team : contains
  User ||--o{ TeamMember : joins
  Team ||--o{ TeamMember : includes
  Organization ||--o{ Lead : owns
  Organization ||--o{ Contact : owns
  Organization ||--o{ Company : owns
  Contact ||--o{ ContactCompany : links
  Company ||--o{ ContactCompany : links
  Pipeline ||--o{ PipelineStage : has
  PipelineStage ||--o{ Opportunity : classifies
  Opportunity ||--o{ OpportunityMember : shares
  User ||--o{ OpportunityMember : collaborates
  Organization ||--o{ Activity : logs
  Organization ||--o{ Task : tracks
  User ||--o{ AuthSession : signs_in
  AuthSession ||--o{ RefreshCredential : rotates
  Organization ||--o{ AuditLog : records
  Organization ||--o{ KnowledgeDocument : indexes
  KnowledgeDocument ||--o{ KnowledgeChunk : contains
  Organization ||--o{ AutomationRule : configures
  AutomationRule ||--o{ AutomationExecution : schedules
  Organization ||--o{ IntegrationEvent : receives
  Organization ||--o{ AgentRun : approves
```

This is a simplified ER diagram. `apps/backend/prisma/schema.prisma` and migrations are authoritative for all 26 models, constraints and relationships. Mermaid rendering is supported in GitHub Markdown.
