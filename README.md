# Planner Copilot

Turns TV + OTT ad briefs (email text, PDF or Excel) into a priced proposal. The copilot does the work and suggests an answer for each flag. The planner accepts, edits or rejects. All data is fictional mock data, and Salesforce is a mock record.

## Run it

```
npm install
npm run dev
```

Open http://127.0.0.1:5173. Copy `.env.example` to `.env` only if you want Supabase Auth and shared storage. Without Supabase, local mode uses sample inventory and local inventory storage. Brief fields are always extracted with deterministic rules; no OpenAI key is needed.

`npm run data` regenerates the mock data and sample briefs.

Run `npm run verify:inventory` to validate the deliberately bad workbook fixture at `samples/inventory-bad.xlsx`.

## Netlify + Supabase deployment

1. Create a Supabase project and run [`supabase/schema.sql`](supabase/schema.sql) in its SQL editor.
2. In Supabase Authentication, enable email/password and create or invite planner accounts. Keep the anon key public and the service-role key private.
3. Connect this repository to Netlify. `netlify.toml` builds the Vite app and routes `/api/*` to the Express Function.
4. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY` in Netlify. Redeploy after setting the build-time `VITE_` values.
5. Sign in using a Supabase Auth account. Inventory uploads are limited to 10 MB, parsed in memory, and never modify or retain the source workbook.

Inventory, audience details, audit history, briefs, approvals, and mock Salesforce records are persisted in Supabase. Inventory edits publish through Supabase Realtime. Checked-in `data/*.json` files are read-only mock and planning inputs.

## Local mode without Supabase

Run `npm run dev` without Supabase environment variables. The app skips sign-in and persists inventory, settings, aliases, and history in the ignored `.planner-copilot/inventory.json` file on the local server. The inventory API validates additions and reruns checks after edits. This local file mode is disabled on Netlify Functions; a Netlify deployment needs a persistent service such as Supabase or Netlify Blobs because function disk storage is temporary.

## How it works

Each module takes the previous module's record and returns its own (see `server/types.ts`).

| Module | File | Output |
|---|---|---|
| M0 Knowledge base | `server/modules/m0-knowledge.ts` | Term, region and mix lookups |
| M1 Brief intake | `server/modules/m1-intake/` | `BriefRecord` |
| M2 Inventory check | `server/modules/m2-inventory.ts` | `InventoryRecord` |
| M3 Pricing | `server/modules/m3-pricing.ts` | `PricingRecord` |
| M4 Plan builder | `server/modules/m4-plan.ts` | `PlanRecord` |
| M5 Review and approval | `server/modules/m5-review.ts` | `Proposal` |
| M6 Salesforce (mock) | `server/modules/m6-salesforce.ts` | `SalesforceRecord` |
| Dashboard | `server/dashboard.ts`, `web/src/Dashboard.tsx` | Status, flags, approvals |

Brief fields are extracted with deterministic rules and resolved through the local knowledge base. No AI API key is required; fields the rules cannot identify stay blank for the planner to review.

To add a brief format, add a parser to `server/modules/m1-intake/parsers.ts`.

## What the copilot decides and what the planner decides

Once the planner ticks "I've checked the brief details", the copilot drafts every step using its own suggestions. Nothing is final until the planner accepts.

| Situation | Copilot suggests, and drafts the plan with it | Planner must |
|---|---|---|
| Rate conflict, last year's rate within the discount limit | Last year's rate | Decide (one click for all) |
| Rate conflict, last year's rate over the limit | The closest rate within the limit, so no approvals are needed | Decide (one click for all) |
| Discount over the limit (only if the planner chooses it) | The approver they last picked | Approve, then the second approver approves |
| Ad length the medium does not allow | Nearest allowed length | Nothing required, the flag stays visible |
| A genre runs out of clear breaks and the plan falls below the budget range | Moves the unspent money to genres with room, and notes it | Nothing required, the note stays visible |

"Accept proposal" stays disabled until every rate conflict is decided and every discount has both approvals.

## Rules to change in mock data

Business rules live in `data/` and are regenerated from `scripts/generate-mock-data.ts`:

- "around" = ±5%, "all in" = includes 18% GST
- Mix: strong 60, some 15, digital 25; mostly 80, few 20
- Linear ad length limit: 10 to 60 sec; OTT: 40 to 90 sec

The suggestion rules are in `recommend` in `server/modules/m3-pricing.ts` and `nearestAllowed` in `server/modules/m4-plan.ts`.
