# Decisions log

Each decision, the alternative considered, and why. Newest last. Open
questions waiting for a decision are listed in `audit.md` §6.

| # | Date | Decision | Alternative considered | Why |
|---|---|---|---|---|
| D1 | 2026-11-28 | Develop on Node 24 (the repo's `.nvmrc`) | Node 26, which was already installed and satisfies `engines >=22` | Match what the authors pinned and what reviewers will most likely run |
| D2 | 2026-11-28 | Audit the data, APIs and policy before writing feature code (`audit.md`) | Start from the plan and fix the data as it comes up | The case is graded on how messy data is handled. Several plan assumptions (duplicate/out-of-order events, PO updates arriving as events, admin app holding revenue) turned out not to hold |
| D3 | 2026-11-28 | Proposed: treat a Salesforce event as a trigger and always evaluate the deal's *current* state, re-fetched from Salesforce | Evaluate the event snapshot | Snapshots go stale (Halden #10 says 30 licences; it's 35). Re-fetching makes order and duplicates harmless. **Pending approval** |
| D4 | 2026-11-28 | Park revenue reporting. Keep the admin app as the hub linking Salesforce, Kleer and Stripe (account ↔ workspace, subscription `billingReference` → Kleer invoice no. / Stripe sub ID), so reporting can be built on it later | Build reporting now, from the admin app or from Salesforce `Amount` | The admin app has no amounts, and `Amount` ≠ ARR on 3 deals. Reporting doesn't help this week's hand-off; the links do |
| D5 | 2026-11-28 | Hard block = wrong or missing data in Salesforce (the rep fixes it). The only block finance may override is a **missing required PO**: "start onboarding anyway" for LTV, with a recorded reason. The invoice still waits for the PO (R3) | Allow override on any check | Overriding wrong data creates the credit notes and VAT disputes the case is about. A missing PO is a timing issue, not a data error |
| D6 | 2026-11-28 | Slack goes to **#closed-won** (the deal is won: what's needed now, then approved and live) and **#finance-billing** (finance actions, PO reminders, payment problems). Lea is told when a customer can start or continue onboarding | A message at every state change | Fewer, actionable messages (Alex, Kim). These are the two channels the hand-off belongs in (people.md) |
| D7 | 2026-11-28 | Write links back to Salesforce (`Subscription_ID__c`, `Invoice_Number__c`) as part of keeping the admin-app linkage intact end to end | Leave Salesforce untouched | The admin app subscription has no opportunity ID, so the deal → subscription link has to live on the deal |
