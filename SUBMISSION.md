# Submission

Fill this in before you submit. Short is fine.

## What I built, and for whom

What does it do, and who uses it?
Maja and tom (and revpos) can log in, understand the link between all the systems, where sales and CS only need to know about their deals and accounts, and status so they do not come into customer talks without infomration they need. 


## Decisions

The choices that shaped it, and what you chose not to build. Where the rules,
the data or the people disagreed, what did you go with and why?

the main decision is that i allowed finace to allow or stop onboarding from happening without a required PO. what this does is allows a customer that the company may benifit from having onboarding on time is worth the trade off of a missing PO.
   - within that decision, i also decided that once PO is collected in salesforce, the invoice can automatically go out, since onboarding decsions means the invoice is correct besides the one missing field. 

I decided that no need to approve in stripe, if no rules are broken. this means self serve on closed won deals are "fast tracked" to billing. 

I decided that for any invoices, it is a one click approve for finance to push the drafts to the customers. 

I decided or assumed that slack is best communication method between teams.

I also decided that the admin tool needs to serve as the bridge between billing systems and salesforce. this bridge allows accurate revenue reporting, with a full circle of salesforce -> admin app -> stripe/kleer -> salesforce. However, i Decided to leave out revenue reporting as whole for the scope. 

I decided that we should get as close to webhooks as possible. this means that a deal closing in salesforce should trigger what to do, how to fix it, and what is needed both on slack, and taking finance quickly to the site. (see below for changes to the mocks to simulate this)

I decided that incorrect data or mismatch from salesforce and billing will not go out, needs to be confirmed/updated by rep in salesforce. THe reason for this is becuase I want to assume that contract stage gets this infomration, possibly in contract or somewhere else where the rep can find it without chasing customer (assumption on signing proscess, out of scope)


### Changes to the mocks

- **Salesforce now publishes events on PATCH** (`src/lib/mock/salesforce.ts`).
  The mock only replayed the 21 seeded events. A PATCH to an opportunity (a PO
  added, a deal moved to Closed Won) published nothing, although
  `docs/apis.md` says Salesforce publishes `closed_won`, `updated` and
  `reopened`. Live changes could never reach the webhook. Now a PATCH that
  changes a value publishes the matching event (with `changedFields` and a
  snapshot) and keeps `IsWon`/`IsClosed` in step with the stage. Delivery is
  still manual through Dev tools, standing in for Salesforce calling the
  webhook. Tests: `test/salesforce-events.test.ts`.
- **A change to an account publishes `opportunity.updated` for its won
  deals** (same file). Billing data lives partly on the account (VAT number,
  invoice email, currency, workspace). Account changes published nothing, so
  a rep fixing a VAT number in Salesforce never reached the app. Salesforce is
  the source of truth and reps should be able to fix anything there, so a
  changed account field now publishes an event per won deal on it, with
  `changedFields` like `Account.VAT_Number__c`. In a real org this would be a
  Flow or Change Data Capture on Account.

## Before it goes live

What would you ask the people involved first? Which of your decisions could
their answers change?

I would mostly ask finance: is there some sort of deal dynamic or ACV size, or strategic reason to approve onbaording to start without a PO? that would help a lot with logic, and my decsions to add an approval gate would become either more stricit, or more loose if finance has an answer. 
I would ask revops: are rep's comp plans based on collected revenue or booked revenue? that would influence how much to chase reps for PO, versus how much The account manager can handle it.
I would ask CS: how well are relationshops pre kickoff call? a chance to have them as possible person contacting customers could be useful. this would change how the system notifies, etc. 
I would ask finance: do we have a connected inbox that can link invoicing to the communication with the customer? if i would expand, then possible updates triggering from the inbox


## How to try it

We'll run `npm install` and `npm run dev`. Where should we click, or what
should we run, to see it work on this week's deals? Anything else we need?

Use Devtools, reset data, and try the curl commands from your terminal to simulate webhooks if you are brave enough! ;)

## What I'd do next

- collections + status: unpaid invoices, card expiring, renewal proration statues
- revenue reporting: chaining stripe + kleer events + admin app to active revenue vs collected, for cash flow and financial metrics
- more robust deal desk: i skipped over this a bit, but when discount is even quotued, be on top if it. easy to find from slack, quick approve, not stalling deals from closing because it has already been figured out
- Contracts as SSOT: assuming salesforce is SSOT, i would much rather have contracts checking with salesforce before closing, along with customer adding info to a deal room, for an overall confidence boost in data integrity before handoff flow even starts. 

## Working with your AI tool

Your first prompt, pasted as you wrote it:

>First prompt (with help of claude drafing it):
I'm doing the Mentimeter RevOps Engineer case in this repo. I have about 3–4 hours
of my own time, so keep scope tight. Don't write any feature code until I approve
the plan in Step 3.

## Step 0 — Setup
If the repo isn't forked and cloned yet, fork BashamL/mentimeter-revops-engineer-case
with `gh` (install it if it's missing), clone it, then run `npm install` and
`npm run dev`, and check that localhost:3000 loads. Commit and push to my fork as we go.

## Step 1 — Read everything first
Read all of these in full before you propose anything:
- README.md, AGENTS.md, SUBMISSION.md
- docs/apis.md (every endpoint, error format and quirk for Salesforce, the admin
  app, Kleer, Stripe and Slack)
- docs/data.md
- docs/context/billing-policy.md, people.md, voices.md
- src/lib/connectors/* (the typed clients I'll use)
- The mock API route handlers under /api/mock/... (how they really behave: VAT
  calculation, Stripe idempotency keys, Slack returning ok:false instead of failing)
- The seed data in .data/db.json: all 18 deals closed 2–6 Nov, their accounts, the
  existing history in every system, and the 21 Salesforce events
- The dev tools page (how it sends events to a webhook, logs requests, resets data)
- The existing pages, and the empty "Your app" page

## Step 2 — Write me an audit (no code)
Put it in docs/notes/audit.md:
1. **Per-deal table** for all 18 deals: billing method (invoice/Kleer vs card/Stripe),
   license count, ARR, PO required/present, VAT number present/valid, whether the
   customer already exists in the admin app / Kleer / Stripe, whether it's already
   billed or provisioned (double-billing risk), owner (AE/RM/CSM), and the
   messiness you found.
2. **Event analysis** for the 21 events: duplicates, out-of-order events, updates
   after Closed Won (e.g. a PO added later, license count changed), events for
   deals or accounts that don't exist, reopened or lost deals.
3. **Billing policy rules** turned into checkable rules (when a PO is required,
   VAT requirements, invoice vs card, etc.). Flag every rule that's ambiguous or
   that the data contradicts, and suggest how to decide it.
4. **Voices**: who wants what (finance vs reps vs CSMs), where they conflict, and
   what my plan below serves or ignores.
5. **Gaps and risks**: anything in my plan below that the data, APIs or policy
   don't support, or that contradicts them. Be blunt.

## My plan (critique it in the audit)
A webhook-driven internal tool for **Finance**:
- A **Salesforce webhook endpoint** receives Closed Won and update events. It is
  idempotent (dedupe by event ID, tolerate out-of-order events and replays), and
  it re-evaluates the deal whenever Salesforce updates it.
- Each deal moves through an explicit **state machine**, roughly: received →
  validated → (blocked: missing PO / missing VAT / other) → draft ready →
  approved by finance → subscription provisioned in the admin app → invoice
  (Kleer) or card charge (Stripe) created → done. Each transition is logged with
  a reason.
- **Finance queue UI** on the "Your app" page: one-click **Approve** when every
  check passes (this provisions the subscription and creates the invoice or
  charge), **Stall onboarding** when a required PO is missing, or **Continue
  anyway** with a recorded reason. Each deal shows exactly which checks pass or fail.
- The **admin app (subscription management) is the source of truth for revenue
  reporting**: closed ARR and collected revenue.
- **Slack notifications** at every state change, sent to the right people (AE,
  CSM, RM, finance channel) with a clear next action ("PO missing, get it from X").
  Handle ok:false responses and retry or surface them rather than failing silently.
- **Automated PO reminders** while a deal is stalled on a missing PO. Locally this
  can be a manual "run reminders" trigger plus an interval. No external
  schedulers; it must run with just `npm install && npm run dev`.
- **Never double-bill**: check existing records before creating anything, and use
  Stripe idempotency keys and an equivalent guard for Kleer.

## Step 3 — First build slice (after I approve)
Propose a short plan for this slice only, then wait for me:
1. Webhook endpoint plus a persisted deal state and event log
2. Validation rules engine (pure functions, unit-tested with Vitest against real
   seed deals, including the messy ones)
3. Slack notifier through the connector, with an ok:false test
4. A minimal "Your app" page that lists deals, their state and failing checks, and
   has Approve and Stall buttons wired to the real mock APIs
5. An end-to-end check: reset the DB, replay all 21 events from the dev tools page,
   and confirm every deal lands in a sensible state, with no duplicate
   invoices/charges/subscriptions in the mock request log

## Rules
- Treat the mocks as third-party APIs: don't change them unless they truly block
  something, and log any change plus the reason in SUBMISSION.md. Never edit the
  seed data. Add test records only in tests.
- No accounts or API keys. Everything runs on `npm install && npm run dev`.
- Run `npm run check` before each commit. Make small commits with clear messages.
- Keep a running docs/notes/decisions.md log: each decision, the alternative you
  considered, and why. I'll use it for SUBMISSION.md and my video.
- When a rule is unclear, don't silently pick one. List it for me to decide, then
  apply my decision consistently.

------


If you wanna include a larger part of your agent session, KUDOS! Just add an
export or a link here, or put the file in the repo. 
- This is in the repo :) - https://github.com/butzujac/mentimeter-revops-engineer-case/blob/main/claude-session.text

Something your tool suggested or built that you changed or threw away, and
why:
- my tool kept on suggesting NOT to have a webhook like flow into the app via salesforce, rather with polling for checks often on deal and other system staes. since i had read the mock API docs, i know that the events in devtools was how i wanted to build it, so i made sure that we got close enough, and this also mentioned in my changes to the mock
Roughly where you spent your time:
- mostly spent planning and audit, and waiting for claude to finish building :)
- For planning: it went very fast after answered all logical questions, becuase running tests was easy, and overall went smooth at the end. a couple edge cases i did not get to, but was actively thinking and scoping before the first commit. 
- I would say about 30-45 minutes waiting to cluade, so account for my time, about 3 and half ours total. 

## Video

Link:
2 looms: 
part 1: https://www.loom.com/share/50cc35e3357f4241a17743777c2734fb
part 2: https://www.loom.com/share/19730ec6623a4ccdb2f75f514fa5afe1
Cut me off at the end of part 2, but my changes to agent suggestions is above :)
Thanks for watching!
