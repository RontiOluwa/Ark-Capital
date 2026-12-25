# Prudent Monitoring REST API

NestJS serves the portal API and hosts the transaction email worker. Feature controllers handle HTTP requests, while PostgreSQL policies and functions enforce data access and transactional business rules.

[System architecture and local setup](../../README.md) · [Frontend architecture](../web/README.md)

## Backend architecture

```mermaid
flowchart TB
    Browser["Next.js browser client"]

    subgraph Nest["NestJS service on Render"]
        Modules["Workspace, Transactions, Monitoring, Finance, Profit, and Market controllers"]
        AuthService["AuthService"]
        Invitations["Invitations module"]
        Worker["Transaction email worker"]
    end

    Auth["Supabase Auth"]
    Data["Supabase PostgreSQL and PostgREST"]
    Evidence["Supabase private evidence bucket"]
    Market["World Bank Pink Sheet"]
    Mail["SMTP relay or local Mailpit"]

    Browser -->|Authenticated REST requests| Modules
    Browser -->|Invite management and activation| Invitations
    Modules -->|Verify token| AuthService
    Invitations -->|Verify staff requests| AuthService
    AuthService -->|Get authenticated user| Auth
    Modules -->|User-scoped queries and workflow RPCs| Data
    Modules -->|Authorized evidence operations| Evidence
    Modules -->|Market workbook fetch| Market
    Invitations -->|Create confirmed invited account| Auth
    Invitations -->|Reserve invite and finish membership| Data
    Invitations -->|Send invitation| Mail
    Worker -->|Claim and complete outbox jobs| Data
    Worker -->|Send event email| Mail
```

## Module responsibilities

| Module | REST surface and responsibilities |
| --- | --- |
| [Auth](src/auth/) | Validates the bearer token against Supabase Auth and creates a Supabase client carrying the same token for user-scoped queries. |
| [Workspace](src/workspace/) | `GET /workspace` returns membership, role-scoped transactions, latest published report data, and financing balances. Staff can manage investee profiles. |
| [Transactions](src/transactions/) | `/transactions` provides list, detail, and creation. The plan endpoint edits the commercial plan and milestones with a version check. |
| [Monitoring](src/monitoring/) | `/transactions/:id/monitoring` manages drafts, evidence, verification, publication, and recommendations. Amendments support additional tonnes and corrected cumulative totals. |
| [Finance](src/finance/) | `/transactions/:id/finance` provides balances, installment schedules, and repayment history. Database writes lock the funding record and reject overpayments. |
| [Profit](src/profit/) | `/transactions/:id/profit-estimate` reads saved estimates and lets staff update the assumptions. A database view derives revenue, profit or loss, and margin. |
| [Market](src/market/) | `/transactions/:id/market-price` checks transaction access, then returns available price series with monthly history and freshness. A shared refresh fetches the World Bank workbook when the cache is due for renewal. |
| [Invitations](src/invitations/) | `/invitations` lets staff invite or resend. Acceptance validates the one-time token, provisions the Auth user, and links the user to the intended organization. |
| [Notifications](src/notifications/) | A background worker in the NestJS process claims durable outbox rows and sends emails for report publication, transaction creation, scheduled payments, and recorded repayments. |

## Monitoring publication and email delivery

```mermaid
sequenceDiagram
    actor Staff as Prudent staff
    participant API as NestJS Monitoring API
    participant DB as Supabase PostgreSQL
    participant Worker as NestJS email worker
    participant SMTP as SMTP relay

    Staff->>API: Save a monitoring draft
    API->>DB: Save observations, cumulative tonnes, and milestone updates
    Staff->>API: Verify revision
    API->>DB: Freeze target and threshold for that revision
    Staff->>API: Publish revision
    API->>DB: Publish report, evaluate shortfall, and record audit event
    Note over DB: Commit makes the revision visible and queues recipient emails
    DB-->>API: Published revision reference
    Worker->>DB: Claim queued emails for authorized recipients
    Worker->>SMTP: Send report details and transaction link
    Worker->>DB: Record result for delivery or retry
```

A transaction lock keeps publication and alert updates consistent. An additional-procurement draft uses the latest published cumulative quantity as its baseline. The published revision becomes the basis for dashboards and current alerts only at publication. Earlier revisions remain available as history.

## Configuration and verification

- `WEB_ORIGIN` is the exact frontend origin used for CORS and links in email. The hosted API binds with `HOST=0.0.0.0` and reads the platform-provided `PORT`.
- User-scoped requests use `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. The email and invitation paths also use server-only `SUPABASE_NOTIFICATION_KEY`, `SMTP_URL`, and `REPORT_EMAIL_FROM`. Persistent market-cache writes use server-only `SUPABASE_MARKET_DATA_KEY`.
- Run `npm run build -w @prudent/api` and `npm run test:unit -w @prudent/api` from the repository root. The root [test guide](../../README.md#run-the-tests) also covers database and browser verification.
