# Prudent Monitoring web application

The Next.js App Router serves the portal on Vercel. Client components manage the Supabase session, call the NestJS REST API, and render the workspace for the signed-in user.

[System architecture and local setup](../../README.md) · [Backend architecture](../api/README.md)

## Browser-to-API architecture

```mermaid
flowchart LR
    User["Staff, investor, or investee"]

    subgraph Next["Next.js web application"]
        Routes["App Router pages"]
        Portfolio["Portfolio session and screen loader"]
        Screens["Workspace shell, dashboards, directories, and transaction panels"]
        Client["Authenticated fetch in transaction-api.ts"]
        Activation["Password setup page"]
    end

    Auth["Supabase Auth"]
    API["NestJS REST API"]

    User --> Routes
    Routes --> Portfolio
    Routes --> Activation
    Portfolio -->|Sign in and manage session| Auth
    Portfolio -->|Render role-specific workspace| Screens
    Portfolio -->|Load workspace and detail| Client
    Screens -->|Read or submit feature data| Client
    Client -->|Bearer token and no-store requests| API
    Activation -->|One-time invitation token and chosen password| API
```

## How a transaction page loads

1. The App Router passes the transaction ID to [`Portfolio`](app/portfolio.tsx). The browser restores the Supabase session or renders the sign-in form.
2. Once signed in, the browser requests `GET /workspace` and `GET /transactions/:id` in parallel. [The REST client](app/transaction-api.ts) adds the Supabase access token in the `Authorization` header.
3. The workspace response supplies the role and visible records. [The workspace shell](app/workspace-shell.tsx) uses that role to choose the navigation. Staff can open setup, organization directories, and editing controls.
4. The [monitoring](app/monitoring-panel.tsx), [finance](app/finance-panel.tsx), [market price](app/market-price-panel.tsx), and [P&L](app/profit-panel.tsx) panels load their own endpoints. This lets the transaction header and other panels render while market data loads.
5. When staff publish a report, the monitoring panel reloads report history and refreshes the transaction summary. Assigned parties see the published changes on their next load. The API and database enforce access independently of the controls displayed in the browser.

The [invitation activation page](app/accept-invitation/page.tsx) reads the one-time value from the URL fragment and posts it with the new password to `POST /invitations/accept`. Once activation succeeds, the recipient signs in with the invited email.

## Routes

| Route | Purpose |
| --- | --- |
| `/` | Sign-in and role-specific dashboard. |
| `/transactions` | Search and filter the transactions available to the account. |
| `/transactions/new` | Staff transaction setup, including funding, commercial plan, and milestones. |
| `/transactions/:id` | Transaction details, evidence, monitoring, repayment schedule, prices, and estimates. |
| `/investors` and `/investees` | Staff directories and organization details. |
| `/accept-invitation` | Password setup through an invitation link. |

The browser build uses `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Configure them in Vercel for the hosted portal. Keep Supabase secret keys and SMTP settings on the API. Run frontend unit tests from the root with `npm run test:unit -w @prudent/web`.
