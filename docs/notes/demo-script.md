# Demo script (about 9 minutes)

## Before recording

1. `nvm use && npm run dev`, then **Dev tools → Reset all systems**.
2. Open tabs: **Your app**, **Dev tools**, **Slack** (#finance-billing and
   #closed-won), **Kleer**, **Stripe**, **Admin app**.
3. Have a terminal with these two commands ready:

```bash
# A rep fixes Alpenblick's account in Salesforce
curl -X PATCH -H 'content-type: application/json' \
  -d '{"Invoice_Email__c":"rechnung@alpenblick.example","VAT_Number__c":"DE123456789"}' \
  http://localhost:3000/api/mock/salesforce/accounts/001Wb0000000dbXAAG

# Kessler's purchasing sends the PO; the rep adds it in Salesforce
curl -X PATCH -H 'content-type: application/json' -d '{"PO_Number__c":"PO-4711"}' \
  http://localhost:3000/api/mock/salesforce/opportunities/006Wb0000000lqRAAK
```

The mock's "today" is the real date (at least 6 Nov), so many start dates are
already in the past. Kessler starts 1 Dec.

## 1. The problem and who it's for (45 s)

- Today a rep or finance re-keys every Closed Won deal into the admin app and
  Kleer or Stripe. The result is wrong counts, missing POs, VAT disputes and
  double billing, and reps can't see what happened.
- **Built for finance (Maja):** one queue where every invoice is previewed and
  approved in one click. It's also for Kim ("trust it, don't relay
  problems"): fixes go to the person who can make them. Reps and the CSM are
  told in Slack.
- **Left out on purpose:** revenue reporting, Deal Desk, collections (see
  section 8).

## 2. Deals arrive (1 min)

- **Dev tools → Send all 21 to webhook.** Then open **Your app**.
- The menu shows 8 ready, 1 missing PO, 8 blocked, 1 withdrawn (Polar Bear was
  reopened), and Done holds the 4 older deals with their payment status
  (Grünwald overdue).
- Say: *each event is a trigger, not data. The app re-reads the deal from
  Salesforce.* Show **Halden → Details → history**: "Snapshot said 30
  licences, Salesforce now says 35. Used the current value."
- Point at the green **Duplicate check** banner. It reads the systems
  themselves.

## 3. Blocked: Salesforce is the source of truth (1.5 min)

- **Blocked** view. Walk through three cards:
  - **Vantera:** 122,400 EUR by card, over the 10k limit (R2)
  - **Arcadia:** a VAT number is there but not a valid French one
  - **Corvid:** 10 licences on the deal, 8 on the line item

  Each card says who fixes it and the exact field.
- **Slack #closed-won:** a reply in the deal's own thread, mentioning the rep,
  with "→ fix in Account › VAT_Number__c".
- **Live fix:** run the Alpenblick curl, then Dev tools → **Send next**.
  Alpenblick moves to **Ready**, and **#finance-billing** gets "🟢 ready to
  approve, fixed: …".
- Mention: account changes published nothing in the mock, so I made them
  publish events. Logged in SUBMISSION.md.

## 4. Ready: preview, approve, done (1.5 min)

- **Ready → Nordlys → Details:** the invoice preview (lines, period, 30 days,
  net, Swedish VAT added by Kleer) and "What approving does". Step 3 ends the
  self-service card subscription. Say: *that is the customer quote in
  voices.md, charged by card after signing an invoice deal.*
- **Approve and send invoice.** In **Done** the card shows what was carried
  out, with IDs. Show:
  - **Kleer:** the invoice is sent
  - **Stripe:** `sub_1PxNordlys…` is set to cancel at period end
  - **Admin app:** SUB-501 ended; the new subscription's billing reference is
    the invoice
  - **Salesforce deal page:** Subscription_ID__c and Invoice_Number__c filled
- Optional: **Halden** (add-on) updates SUB-502 to 95 seats and prorates 111
  days (3,134.48 GBP).
- **Approve all** for the rest.

## 5. Missing PO: finance decides, the invoice goes out once (1.5 min)

- **Missing PO → Kessler:** type a reason ("Kickoff booked 1 Dec") and click
  **Start onboarding anyway**. The subscription is live, and there's no
  invoice yet in Kleer.
- **Run reminders:** "⏰ PO reminder … starts 1 Dec (in N days) … @Alex please
  get the PO from Uwe Brandt" in #finance-billing, plus an onboarding reminder
  in the thread. Press it again: nothing is sent (throttled).
- Run the **Kessler PO curl**, then Dev tools → **Send next**. Kessler moves
  to **Done**:
  - the invoice is sent with PO-4711, once
  - #finance-billing gets "📨 PO arrived, invoice sent automatically"
  - the thread gets "onboarding can continue"

## 6. Proving "never twice" (45 s)

- Dev tools → **Clear sent → Send all**, then **Re-check all**, then click
  Approve on anything in Done.
- The duplicate check still says none. Point at the write-back events: they
  show as "Ignored: only the app's own write-back changed".
- Mention the tests: approving after the app lost its own records still finds
  the existing invoice and charge (idempotency keys plus a lookup in the
  target system).

## 7. Onboarding (30 s)

- **Done → Nordlys:** pick a date, give a reason, click **Delay** (reminders
  pause), then **Onboarding started** (🚀 in the thread, reminders stop). No
  customer chasing: onboarding is ours to do.

## 8. Choices, what's left out, what's next (1.5 min)

- **Hard blocks vs the one override.** Wrong data is never overridden.
  Finance may start onboarding without a PO, for LTV. Approval holds only
  while the data is unchanged.
- **Not built:**
  - Deal Desk (Lumen's discount just blocks)
  - collections (overdue and failed-card follow-up; the data is shown)
  - Torvik's year-2 invoice
  - undoing a deal reopened after billing (it's flagged for a credit note)
  - revenue reporting (the admin app links everything, but holds no amounts)
- **For real:**
  - a Salesforce Platform Event or CDC subscription instead of Dev tools
  - a scheduled job for reminders
  - a real database with per-deal locking
  - auth, so "approved by" is a person
- **One thing the AI got wrong or didn't think of** (pick yours):
  - It first recommended polling Salesforce for changes. When I pushed on
    `docs/apis.md`, it turned out the mock didn't publish the events its own
    docs promise, so fixing the mock (and listening on the webhook) was the
    better answer.
  - It didn't post anything when a PO arrived on an undecided deal; I caught
    that in testing.
  - Its first plan treated the admin app as the revenue source of truth.
    It has no amounts.
