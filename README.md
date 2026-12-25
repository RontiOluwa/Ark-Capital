# Prudent Monitoring

## System architecture

Prudent Monitoring is an npm workspace with a Next.js portal, a NestJS REST API, and a shared Supabase project. Vercel hosts the portal and Render hosts the API, including the transaction email worker.

```mermaid
flowchart LR
    Users["Prudent staff, investors, and investees"]

    subgraph Clients["Web application"]
        Web["Next.js portal on Vercel"]
    end

    subgraph Backend["Backend on Render"]
        API["NestJS REST API"]
        Worker["Transaction email worker"]
    end

    subgraph Supabase["Supabase"]
        Auth["Auth"]
        DB["PostgreSQL with row-level security"]
        Storage["Private evidence storage"]
    end

    Market["World Bank Pink Sheet"]
    Mail["SMTP relay or local Mailpit"]

    Users --> Web
    Web -->|Email and password sign-in| Auth
    Web -->|HTTPS with access token| API
    API -->|Verify user| Auth
    API -->|User-scoped queries and RPCs| DB
    API -->|Authorized uploads and downloads| Storage
    API -->|Fetch monthly price workbook| Market
    Worker -->|Claim delivery jobs and record results| DB
    Worker -->|Transaction notifications| Mail
    API -->|Account invitations| Mail
```

- **Identity and access.** Supabase Auth establishes identity. Organization membership and transaction assignments determine what a signed-in user can see. NestJS forwards the user token to Supabase so database and storage policies enforce access on each request.
- **Workflow and data.** PostgreSQL stores the transaction plan, milestone progress, reports, financial records, and market price cache. Database functions handle atomic writes such as report publication and repayment posting.
- **External integrations.** NestJS imports World Bank monthly prices on demand and uses a cached benchmark when a refresh fails. PostgreSQL queues transaction notifications, and the NestJS worker delivers them through SMTP.

| Location | What it contains |
| --- | --- |
| [Web application](apps/web/README.md) | Portal components, session handling, and the browser-to-API request flow. |
| [NestJS API](apps/api/README.md) | Feature modules, REST endpoints, database boundaries, and external integrations. |
| [Supabase migrations](supabase/migrations/) | Schema, row-level security, workflow functions, and notification triggers. |
| [Integration and end-to-end tests](tests/) | Embedded PostgreSQL tests and Playwright workflows. |

## Features

The portal covers Supabase sign-in, transaction lists and details, and staff-only transaction setup. Staff select an existing investee and investor, enter deployed capital, enter the commercial activity and planned dates when available, set a procurement target and shortfall threshold, and add dated milestones. PostgreSQL saves the setup in one transaction. A missing or out-of-scope transaction returns the same API response.

The dashboard adapts to staff, investor, and investee accounts. Staff can open organization directories and drill into commodity rankings. The portfolio displays capital deployed, principal repaid, and outstanding principal. Procurement alerts appear from the latest published monitoring revision.

Prudent staff use **Record repayment** on a transaction to post an amount already received against an assigned investor’s funding. Payments are stored in kobo, with the payment date, optional reference, and recording account. Investor and investee access is scoped to their financing or transaction. The database serializes payments on each funding record and rejects overpayments. A retry with the same submission ID returns the original entry.

Under **Scheduled obligations**, Prudent staff can add agreed principal installments and due dates for each assigned investor. Recorded principal repayments are credited to the earliest due installment first. The app calculates paid and remaining amounts and flags overdue installments using the Lagos calendar date. Scheduled installments can cover part or all of the original deployed capital, and both assigned parties can read the schedule.

Open a transaction as staff to create a monitoring draft, record actual procurement, and attach private evidence. Verification freezes the revision and its comparison targets. Publication makes the report and evidence available to assigned parties and records any threshold alert and the audit event together. A new amendment remains private until verified and published. The Alpha seed includes a 100-tonne target and a 10% shortfall threshold.

Use **Add recommendation** on the latest published revision’s procurement alert to record a recommendation and, if applicable, an action taken. A later publication closes recommendations on earlier alerts. Drafts and verified-but-unpublished revisions leave the latest published alert active. Assigned parties can still read historical recommendations alongside their original alerts. Each entry records the staff account and timestamp for traceability.

### Commodity market price

The transaction page charts 12 months of World Bank Pink Sheet prices in each series’ published unit. It also shows the latest observation, source update date and retrieval time. Expand **View monthly values** to read the underlying observations. Open Horizon Trading as staff or Investor A to see soybeans. Transactions match the workbook’s price series by commodity name or a supported alias. Select the benchmark series when a commodity has several country or grade variants. Transactions without a matching commodity show an unavailable message.

NestJS finds the latest monthly workbook on the [World Bank Commodity Markets page](https://www.worldbank.org/en/research/commodity-markets). Opening the market price panel checks the cache and refreshes it when the last successful retrieval is eight hours old. If a refresh fails, the API retries on demand after five minutes and can serve the last valid observation. An observation more than two calendar months behind is marked outdated.

The local dev runner loads the Supabase cache-write key in memory from the CLI. For a hosted API, set `SUPABASE_MARKET_DATA_KEY` to the server-only Supabase secret key and apply the migration. Without the key, NestJS can fetch prices and keep an in-memory cache during that process.

### Investor and investee invitations

Prudent staff can create a profile from the Investors or Investees directory and enter a contact email. A one-time link lets the recipient choose a password within 48 hours. After activation, the recipient uses the invited email to sign in. Their organization membership and transaction assignments determine what they can see.

The profile shows whether the invitation was sent or accepted. Staff can resend a pending invitation, which replaces the previous link. If delivery fails, the profile stays saved. For local testing use the [Mailpit inbox](http://127.0.0.1:55424). Hosted invitations use the same server-side Supabase and SMTP settings as report publication emails.

### Estimated profit and loss

Prudent staff enter expected tonnes sold, expected selling price in naira per tonne, and total attributable costs for the goods expected to sell. Only users with access to the transaction can view the estimate. Staff can revise the assumptions.

Projected revenue is expected tonnes sold multiplied by selling price per tonne, rounded to the nearest kobo. Estimated profit or loss is projected revenue minus attributable costs. Margin is estimated profit or loss divided by projected revenue, multiplied by 100. The margin is undefined if projected revenue is zero.

For example, 80 tonnes at ₦1.5 million gives ₦120 million projected revenue. With ₦100 million in costs, estimated profit is ₦20 million and margin is 16.67%. Include costs such as procurement, processing, transport and handling in the cost assumption. The calculation does not use financing principal or repayments as costs or revenue.

### Procurement amendments

For the first report, enter the actual tonnes sourced so far. A new amendment defaults to **Additional procurement**. The app adds that quantity to the latest published cumulative total. Use **Corrected cumulative total** when you are replacing the total instead. Drafts and verified revisions awaiting publication leave the current alert and dashboard totals unchanged.

### Transaction notification emails

- **Report published** includes the revision, verified procurement, target, shortfall, threshold, risk alert status, and published findings.
- **Transaction created** includes the parties, commodity, deployed capital, and any recorded commercial plan and milestones.
- **Payment scheduled** includes the principal amount, due date, remaining installment amount, and any note.
- **Repayment recorded** includes the principal received, payment date, any reference, and the updated principal balances.

Emails go separately to confirmed contacts for the assigned investor and investee. Payment emails go to the investor on that funding record and the investee. The worker checks current access again before delivery. Emails link to the signed-in transaction page, where supporting evidence remains available. An operation retried with the same reference does not queue another notification. The worker retries SMTP errors. A duplicate delivery is still possible if SMTP accepts a message before the worker can record it as sent.

Use `npm run dev` and open the [Mailpit inbox](http://127.0.0.1:55424) to inspect local messages. Mailpit captures messages locally. For a hosted deployment configure `SUPABASE_NOTIFICATION_KEY`, `SMTP_URL`, `REPORT_EMAIL_FROM`, and the public `WEB_ORIGIN` on the API, then keep the API process running. The migration preserves existing queued report messages. It does not backfill past transaction or payment events.

## Run locally

Use Node.js 22 or later and a running Docker engine.

```sh
npm ci
npm run supabase:start
npm run demo:setup
npm run dev
```

If Docker cannot start the standard Supabase images, try the official slim images with `SUPABASE_USE_SLIM_IMAGES=true npm run supabase:start`. Keep the same image setting on subsequent starts of that local stack.

Open the [local portal](http://127.0.0.1:3100). NestJS listens on port 3101. The setup command seeds fictional accounts and records in the local Supabase instance and creates ignored app configuration files. It does not persist the Supabase admin key or replace existing app configuration. The password below is for local demo accounts only.

### Local demo accounts

| Role | Email | Transaction access |
| --- | --- | --- |
| Prudent staff | `staff@prudent.example` | All three sample transactions |
| Alpha Commodities (investee) | `alpha@prudent.example` | Alpha Commodities |
| Investor A | `investor-a@prudent.example` | Alpha Commodities and Horizon Trading |
| Investor B | `investor-b@prudent.example` | Meridian Minerals |

All four accounts use the local demo password `Prudent-local-demo-2026!`. Run `npm run demo:setup` to seed them in local Supabase.

## Run the tests

```sh
npx playwright install chromium
npm run test:unit
npm run test:policy
npm run test:access
npm run build
```

Frontend unit tests live in [apps/web/app](apps/web/app/finance-format.test.mjs). They exercise repayment progress and exact amounts. Backend unit tests live beside the [finance](apps/api/src/finance/principal-entry.input.test.mjs) and [transaction](apps/api/src/transactions/transaction-setup.input.test.mjs) validators. Run one app's tests with `npm run test:unit -w @prudent/web` or `npm run test:unit -w @prudent/api`.

The database tests in [tests](tests/) apply the checked-in migrations against embedded PostgreSQL. They cover investor isolation and procurement alert boundaries. Unit and embedded database tests do not need Docker. The browser tests require the real local Supabase stack and start the two apps if needed. They verify that Investor A can open Alpha, Investor B can see their own portfolio but receives a 404 for Alpha's direct link, and an unauthenticated API request receives a 401. To run with an installed Google Chrome, set `PLAYWRIGHT_CHANNEL=chrome`.

The transaction setup test creates a fictional record prefixed with `QA transaction setup`. It checks staff creation, field validation, atomic rejection of a mismatched organization, and access for assigned parties. Use a local development instance for these tests.

For a hosted environment, deploy both apps, configure the equivalent environment variables, and use a dedicated Supabase project with the checked-in migration. Provision hosted demo users separately. The local seed command intentionally accepts only loopback Supabase URLs.

## AI tools and technology used

- **OpenAI Codex** assisted with interpreting the assessment, drafting architecture diagrams, implementing features, writing and running tests, and diagnosing deployment issues. The application itself uses deterministic business rules and database calculations.
- **Frontend** uses Next.js App Router, React, and TypeScript. Recharts renders commodity price history, and Lucide supplies interface icons.
- **Backend** uses NestJS on Node.js with an HTTP REST API. PostgreSQL functions and views handle report publication, risk alerts, repayment balances, and estimated P&L.
- **Data and authentication** use Supabase Auth, PostgreSQL with row-level security, and a private Supabase Storage bucket for inspection evidence.
- **Market data and email** use the World Bank Pink Sheet monthly workbook and Nodemailer over SMTP. Mailpit captures local test email.
- **Development, testing, and hosting** use npm workspaces, Docker and the Supabase CLI for the local stack, Node.js unit tests, PGlite database tests, and Playwright browser tests. The frontend runs on Vercel and the API runs on Render. Architecture diagrams use Mermaid.

## Known limitations and incomplete features

- **Market data** comes from one provider and updates monthly. A commodity must match a published series or a configured alias. Unmatched commodities show an unavailable state. Live spot prices and commodity-price movement alerts are outside the current scope.
- **Risk alerts** cover procurement shortfalls against a configured threshold. Prudent staff enter mitigation recommendations and actions.
- **Estimated P&L** uses staff-entered sales volume, selling price, and cost assumptions. Actual sales, invoices, and realized profit are outside the current scope.
- **Payments** are recorded in the principal ledger. The platform does not initiate payments or reconcile them against bank statements.
- **Invitation setup** creates an organization with one initial invited contact. The staff UI does not yet support inviting additional contacts to an existing organization.
- **Hosted email** requires an active SMTP relay and a verified sender. Delivery was verified locally through Mailpit. Real-inbox delivery on the hosted deployment still needs confirmation after SMTP configuration.
