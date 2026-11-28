# Audit: this week's Closed Won hand-off

Written before any feature code. Sources: README, AGENTS.md, `docs/`, every
connector in `src/lib/connectors/`, every mock in `src/lib/mock/`, the seed in
`data/seed/`, the Dev tools page and the existing pages. Numbers were computed
from the seed with scripts, not estimated.

Shorthand: **SF** Salesforce, **AA** admin app, **WS** workspace, **AE / RM /
CSM** as in the README. "R1–R8" are the rules in `docs/context/billing-policy.md`.

---

## 1. Per-deal table

18 opportunities got a `closed_won` event this week. 17 are still Closed Won.
Polar Bear was reopened. Nothing is set up yet: every deal has
`Subscription_ID__c` and `Invoice_Number__c` empty, and no Kleer invoice has a
`foreignId`.

ARR here means the yearly subscription value from the line item. It leaves out
the one-off ONB package and divides multi-year deals into years. It is often
**not** the same as `Amount`.

| # | Deal (type) | Owner (opp) · acct owner · CSM | Pay → system | Plan × lic | ARR | PO req / present | VAT (country) | Exists in AA / Kleer / Stripe | Already billed or provisioned? | Messiness | Expected verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | **Nordlys Energi** (New) | Sam Lind AE · Elin Holm RM · Lea Fischer | Invoice → Kleer | ENT × 120 | 432,000 SEK | No / – | SE556677889901 ✓ (Sweden, 25% VAT is correct) | WS-1001 linked, SUB-501 PRO × 20 (Stripe, autoRenew) / no / `cus_R4nB7wZk2LmP0a` + `sub_1PxNordlys7Hq2Lw` | **Yes, PRO by card.** The Stripe sub renews on 15 Nov, the same day ENT starts | An upgrade recorded as "New". R7: the Stripe sub must be set to not renew and SUB-501 ended, or the customer pays twice. This is exactly the customer in voices.md and the Oct #deal-desk thread. Billing contact email `karin.ström@` is non-ASCII. Context arrived later in event #12 | Ready, with R7 steps |
| 2 | **Brightwell Health** (New) | Jordan Reyes AE | Card → Stripe | PRO × 15 | 3,900 USD | No / – | – (US) | – / – / – | No | Clean happy path. Start date 4 Nov is already past. Invoice email is `it@` | Ready |
| 3 | **Kessler Logistik** (New) | Alex Berg AE | Invoice → Kleer | ENT × 80 | 26,496 EUR | **Yes / missing** | DE811223344 ✓ (Germany) | WS-2207 **unlinked** self-service, same domain / – / – | No | R3 blocks Kleer. Description says the PO comes "in a few days", but **no event ever brings it**. Must link the existing self-service WS rather than create a second one | Blocked: PO |
| 4 | **Halden & Co** (Add-on, co-term) | Hannah Okafor RM · Hannah · Lea | Invoice → Kleer | ENT +35 (60 → 95) | +10,307.50 GBP ARR | **Yes / PO-7781** ✓ | GB123456789 (UK, non-EU, 0%) | WS-1004, SUB-502 ENT × 60 to 2027-02-28 / 1042 / – | Original deal billed (2026-0142, paid). The add-on isn't | Licence count changed **after** Closed Won (30 → 35, event #19). R6: update SUB-502 to 95 seats, don't create a sub. The invoice must be **prorated**: 10 Nov → 28 Feb = 111 days → **3,134.61 GBP**, while `Amount` holds the full-year 10,307.50 | Ready (once the proration rule is decided) |
| 5 | **Vantera Group** (New) | Noor Haddad AE | **Card** → Stripe | ENT × 400 | 122,400 EUR | No / – | NL001234567B01 ✓ | – / – / – | No | **R2 violated**: 122,400 EUR by card, more than 12× the 10k cap. Legacy CC checkbox also ticked. Billing contact email `sanne.de vries@` has a space, so the Kleer and Stripe mocks both reject it | Blocked: R2 |
| 6 | **Alpenblick Versicherung** (New) | Alex Berg AE | Invoice → Kleer | ENT × 50 | 18,000 EUR | No / – | **Missing** (Germany, EU) | – / – / – | No | R4 fails twice: no VAT number **and** no `Invoice_Email__c`. Kleer would charge 25% Swedish VAT, which the customer will dispute. Starts 15 Nov | Blocked: R4 |
| 7 | **Fjordline Media** (New) | Sam Lind AE | Invoice → Kleer | ENT × 40 + ONB | 13,680 EUR | No / – | NO987654321MVA (Norway, non-EU, 0%) | – / – / – | No | `Amount` 14,980 includes the one-off ONB (1,300). R8 gives 13,680, and #closed-won announced 14,980 as if it were ARR. The invoice needs 2 lines; the AA subscription is ENT only. Norwegian account billed in EUR | Ready |
| 8 | **Corvid Analytics** (New) | Jordan Reyes AE | Card → Stripe | PRO × **10 or 8?** | 2,080 USD (8 lic) | No / – | – (US) | WS-2405 **unlinked** "Corvid", same domain / – / – | No | `Number_of_Licenses__c` = 10, but the line item and `Amount` = 8. Jordan said in #revops-help that they signed for 8. R8 on the header fields gives 2,600 ≠ 2,080 | Blocked: licence mismatch |
| 9 | **Lumen Hochschule** (New) | Alex Berg AE | Invoice → Kleer | ENT × 200 | 43,200 EUR | Yes / 4500098812 ✓ | DE298765432 ✓ | – / – / – | No | **40% discount, `Discount_Approval__c` = Pending.** Policy: >25% needs Deal Desk approval *before booking* | Blocked: discount approval |
| 10 | **Sable & Finch** (New) | Priya Shah AE · Priya · – | Card → Stripe | PRO × 25 | 5,250 GBP | No / – | GB987654321 (UK) | WS-1010 linked, SUB-504 PRO × 5 / – / `cus_P9xT2vYh6QdK3s` + `sub_1PxSable3Kd9Vb` (**past_due**) | **Yes, 5 PRO by card, unpaid since Oct** | An expansion recorded as "New" (R7). The card expired 09/2026, so a new Stripe sub would be created `past_due` at once. Tom hasn't been told. Without R7, the customer is billed for 30 seats | Blocked: card + R7 decision |
| 11 | **Torvik Bygg** (New, 2 years) | Sam Lind AE | Invoice → Kleer | ENT × 30 | 120,000 SEK | No / – | SE556112233401 ✓ (Sweden, 25%) | – / – / – | No | `Amount` 240,000 is the 2-year total; the line item is 120,000. "Invoiced annually" means invoice year 1 only (20 Nov 26 → 19 Nov 27). The year-2 invoice is nobody's job yet. Contact email `erik.nyström@` is non-ASCII | Ready |
| 12 | **Maris Shipping** (New) | Alex Berg AE | Invoice → Kleer | ENT × 60 | 19,440 EUR | No / – | CHE-123.456.789 MWST (Switzerland, non-EU, 0%) | – / – / – | No | **The account currency is CHF; the deal is EUR.** R8 says "in the account's currency", and there is no CHF price in the pricebook | Needs a decision |
| 13 | **Okapi Learning** (Renewal) | Hannah Okafor RM · Hannah · Lea | Invoice → Kleer | ENT × 50 (was 45) | 18,525 USD | No / – | – (US) | WS-1013, SUB-503 ENT × 45 ends 30 Nov / 1077 / – | Previous term billed and paid | The policy says nothing about renewals: create a new subscription from 1 Dec, or extend SUB-503? | Ready (once the renewal rule is decided) |
| 14 | **Quill & Ink Publishing** (New) | Priya Shah AE | Invoice → Kleer | ENT × 30 | 10,800 EUR | No / – | IE6388047V ✓ (Ireland) | – / – / – | No | **Backdated start: 1 Oct 2026** (trial). The service period starts before the invoice date | Ready |
| 15 | **Helix Pharma** (New) | Sam Lind AE | Invoice → Kleer | ENT × 150 | 47,520 EUR | No / – | DK12345678 ✓ (Denmark) | **2 unlinked** self-service WS on the same domain: WS-2310 Helix R&D (34 members, owned by the billing contact) and WS-2311 Helix Commercial (12) / – / – | No | Which workspace gets Enterprise? Merge them? A machine shouldn't guess | Blocked: workspace choice |
| 16 | **Arcadia Retail** (New) | Noor Haddad AE | Invoice → Kleer | ENT × 35 | 12,600 EUR | No / – | **`FR 12 3456`: present but malformed** (France, EU) | – / – / – | No | A presence-only check passes, and Kleer charges 0% on an invalid VAT ID. That is wrong in the other direction from Alpenblick | Blocked: VAT invalid |
| 17 | **Polar Bear Studios** (New) | Sam Lind AE | Card → Stripe | PRO × 3 | 720 EUR | No / – | FI12345678 ✓ | – / – / – | No | **Reopened** (event #17) 30 hours after Closed Won. Now in Negotiation. Anything created between #5 and #17 must be undone | Withdrawn |
| 18 | **Wavecrest Hotels** (New) | Noor Haddad AE | Invoice → Kleer | ENT × 28 | 10,080 EUR | No / – | ESB12345678 ✓ (Spain) | – / – / – | No | The legacy `Credit_Card_Payment__c` is **true** but the payment method is Invoice. At 10,080 EUR it is just over the R2 cap, so Invoice is right. Contact email `lucía.navarro@` is non-ASCII | Ready |

**Tally of expected verdicts:** 8 ready (Nordlys, Brightwell, Halden, Fjordline,
Torvik, Okapi, Quill, Wavecrest; Halden and Okapi once their rules are decided),
1 needs a decision (Maris), 8 blocked (Kessler, Vantera, Alpenblick, Corvid,
Lumen, Sable & Finch, Helix, Arcadia), 1 withdrawn (Polar Bear).

### Cross-cutting data findings

- **The record type lies twice.** Nordlys and Sable & Finch are "New" but both
  already have a paid subscription. Detect upgrades from existing AA, Stripe
  and Kleer records, not from `RecordType`.
- **Self-service workspaces aren't linked.** Kessler and Corvid have one
  matching workspace by domain. Helix has two. Account `Website` host =
  workspace `domain` is the only join key.
- **Kleer customer matching by name is unsafe.** Seed customer 1103 is
  "Grunwald Bank AG" but the SF legal name is "Grünwald Bank AG". Match by
  `Kleer_Customer_Number__c` first, then by VAT number. Only Halden (1042) and
  Okapi (1077) are already linked this week.
- **`Amount` ≠ ARR** on 3 deals: Fjordline (+ONB), Torvik (2 years) and
  Halden (full year on a prorated add-on). Corvid's header fields disagree with
  its own line item.
- **Emails the systems will choke on.** One has a space (`sanne.de vries@`,
  which Kleer and Stripe reject with 422/400). Several are non-ASCII
  (`ström`, `nyström`, `lucía`): the mock accepts them, real mail servers often
  don't. These are contact emails; account `Invoice_Email__c` values are all
  plain, except Alpenblick's, which is missing.
- **New Enterprise customers have no CSM.** `CSM__c` is set only on
  Nordlys, Halden and Okapi, and it's Lea, the only CSM, even for US Okapi.
  Lea's "workspace on the start date" has no owner on 12 deals.
- **History repeats.** Tidewater was invoiced for 25 instead of 52 seats in
  August (credit note 2026-0258). Grünwald's PO came three weeks late. The
  Oct #deal-desk thread predicts the Nordlys double charge.

---

## 2. Event analysis (21 events)

| # | When | Type | Deal | Changed | Note |
|---|---|---|---|---|---|
| 1 | 2 Nov 13:30 | closed_won | Fjordline | StageName | |
| 2 | 2 Nov 16:05 | closed_won | Corvid | StageName | Snapshot carries the 10-vs-8 licence conflict |
| 3 | 3 Nov 09:12 | closed_won | Nordlys | StageName | Snapshot **has no Description**. The upgrade context only arrives in #12 |
| 4 | 3 Nov 10:40 | closed_won | Brightwell | StageName | |
| 5 | 3 Nov 12:00 | closed_won | Polar Bear | StageName | Reopened by #17 |
| 6 | 3 Nov 15:45 | closed_won | Lumen | StageName | Discount still Pending |
| 7 | 4 Nov 10:00 | closed_won | Maris | StageName | |
| 8 | 4 Nov 11:20 | closed_won | Sable & Finch | StageName | |
| 9 | 4 Nov 14:05 | closed_won | Kessler | StageName | PO missing; no later event adds it |
| 10 | 4 Nov 15:30 | closed_won | Halden add-on | StageName | **Stale snapshot**: 30 licences, 8,835 GBP. Corrected by #19 |
| 11 | 4 Nov 17:10 | closed_won | Quill & Ink | StageName | |
| 12 | 5 Nov 08:47 | **updated** | Nordlys | Description | No billing field changed, but it changes what's correct (R7) |
| 13 | 5 Nov 09:40 | closed_won | Torvik | StageName | |
| 14 | 5 Nov 11:00 | closed_won | Vantera | StageName | |
| 15 | 5 Nov 14:30 | closed_won | Okapi renewal | StageName | |
| 16 | 5 Nov 16:20 | closed_won | Alpenblick | StageName | |
| 17 | 5 Nov 17:45 | **reopened** | Polar Bear | StageName, Description | Back to Negotiation |
| 18 | 6 Nov 09:05 | closed_won | Helix | StageName | |
| 19 | 6 Nov 10:15 | **updated** | Halden add-on | Name, Number_of_Licenses__c, Total_Licenses__c, Amount | 30 → 35 licences, 8,835 → 10,307.50 GBP, 2 days after close |
| 20 | 6 Nov 11:30 | closed_won | Arcadia | StageName | |
| 21 | 6 Nov 13:50 | closed_won | Wavecrest | StageName | |

What the seed feed **does** contain:

- **One stale snapshot** (#10 → #19, licence count changed after close) and
  **one context-only update** (#12).
- **One reopen** (#5 → #17).
- **Snapshot ≠ current** for exactly 3 events (#3, #5, #10). Everything else
  matches the opportunity as it is now.

What it **does not** contain. Your plan expects these, so the seed won't
exercise them:

- **No duplicates.** `replayId` values are unique, 1–21. Duplicates only
  happen if you press *Clear sent* then *Send all* on Dev tools, or with
  synthetic events in tests.
- **No out-of-order delivery.** `occurredAt` is strictly increasing, and Dev
  tools sends in order, one at a time.
- **No events for unknown deals or accounts.** All 18 opportunities and their
  accounts exist.
- **No Closed Lost** events, and no event type for it.
- **No "PO added later" event.** Kessler's PO never arrives. Worse, the mock's
  `PATCH /opportunities/:id` **does not publish an event**, and account
  fields (VAT, invoice email, PO-required) never produce events at all. A
  purely event-driven re-check will never notice a fix.
- There's no event ID other than `replayId`. Dedupe on `replayId` (plus
  `opportunityId` + `occurredAt` as a sanity check).

**Implication:** treat an event as a *trigger*, not as data. On every event,
re-fetch the opportunity (`salesforce.getOpportunity`) and its account, and
evaluate that. This makes order and staleness irrelevant: #10 evaluated late
already sees 35 licences. You still need a **manual "Re-check" button** (and
reminders can re-check too), because fixes in Salesforce never arrive as events.

The #closed-won Slack posts were made from snapshots too: Halden is announced
as "30 licenses, 8,835 GBP" and Corvid as "10 licenses".

---

## 3. Billing policy as checkable rules

Each check is a pure function of (current opportunity + line items, account,
existing AA, Kleer and Stripe records). **Hard** means it can't be overridden;
**Soft** means finance may continue with a recorded reason. The hard/soft split
is my suggestion, for you to decide.

| ID | Check | Inputs | Fails this week | Ambiguity / data contradiction | Suggested decision |
|---|---|---|---|---|---|
| R1 | `Payment_Method__c` ∈ {Invoice, Card}. Invoice → Kleer, Card → Stripe. Ignore `Credit_Card_Payment__c` | opp | none (Wavecrest is a warning) | Legacy checkbox contradicts the method on Wavecrest | Method wins; show the checkbox conflict as info only |
| R2 | If Card: first-year amount in EUR ≤ 10,000 | opp, line items, FX | **Vantera** | No FX rates given. Is "first-year amount" net of discount, excl. VAT, incl. ONB? | Fixed FX table derived from the ENT pricebook (1 EUR = 11.11 SEK / 1.0833 USD / 0.8611 GBP); net, excl. VAT, incl. one-offs. **Not outcome-sensitive this week**: card deals are 1.9k–6.1k EUR or 122k. Hard |
| R2b | Violation handling | | Vantera | Auto-route to Kleer, or send back to the rep? | Block and ask the rep (Noor). The contract may say card; the rep owns the data |
| R3 | If `Account.PO_Required__c`: no Kleer invoice until `PO_Number__c` is set | account, opp | **Kessler** | RM exemption for long-standing customers is unsettled. Does a missing PO also block *provisioning*? | Exemption: **doesn't change anything this week** (the only failure, Kessler, is a new prospect). Provisioning: your call, see §5.6. Soft (finance override with reason) |
| R4a | Invoice needs `Legal_Entity_Name__c` and a billing email | account | **Alpenblick** (email) | Which billing email: `Invoice_Email__c` or the billing contact's email? | `Invoice_Email__c` only; the billing contact becomes `yourReference`. Hard |
| R4b | EU country ≠ Sweden ⇒ VAT ID present **and well-formed** | account | **Alpenblick** (missing), **Arcadia** (malformed) | The policy says "needs a VAT ID", not "valid" | Per-country format check (e.g. `^FR[0-9A-Z]{2}\d{9}$`, `^DE\d{9}$`); no VIES lookup. Hard, because wrong VAT means a credit note |
| R5 | One subscription and one invoice/payment per deal, even on re-delivery | local ledger, Kleer `foreignId`, Stripe idempotency + metadata, AA subs | n/a | Kleer has no idempotency; Stripe keys only replay *successful* calls and reject a changed body | A step ledger keyed by `oppId:step`. Look up by `foreignId` / `metadata.salesforce_opportunity_id` before every create. Deterministic Stripe keys |
| R6 | Add-on ⇒ PATCH the existing sub's seats to `Total_Licenses__c`, end date unchanged. Invoice prorated by day | opp, AA sub | Halden is in scope | Day count (inclusive?), /365 or /366, rounding, and how to show it on the line. `Amount` is the full-year figure | Inclusive days / 365 → **111/365 → 3,134.61 GBP**. Put the prorated unit price on the line (35 × 94.27 × 0.95 = 3,134.48) or the exact total? Pick one |
| R6b | `Total_Licenses__c` = existing seats + `Number_of_Licenses__c` | opp, AA sub | none (60 + 35 = 95 ✓) | | Hard check: catches the Tidewater-style typo |
| R7 | If the account already has an active sub (AA or Stripe) that the deal replaces ⇒ end it so it doesn't renew or overlap | AA, Stripe | Nordlys, Sable & Finch | "Ended" how: Stripe `cancel_at_period_end` or cancel now? Refunds/proration? Same plan with more seats (Sable) counts as "moving plan"? | Nordlys: `cancel_at_period_end` (paid through 14 Nov, ENT starts 15 Nov) + SUB-501 → Ended, autoRenew off. Sable: your call, see the decisions list |
| R8 | `Amount` ≈ licences × list price × (1 − discount), in the **account's** currency; list price = pricebook; line items agree with header fields | opp, line items, pricebook, account | **Corvid** (10 vs 8), **Maris** (CHF ≠ EUR); explains Fjordline, Torvik, Halden | `Amount` includes ONB and multi-year totals. Maris's deal currency ≠ account currency, and there's no CHF price | Compare R8 against the **subscription line item**, not `Amount`. Header/line mismatch = hard block. Currency mismatch = your call |
| P1 | Payment terms 30 days | | | | Always send `paymentTermsDays: 30` |
| P2 | Multi-year "Invoiced annually" ⇒ invoice year 1 only | opp | Torvik in scope | AA sub end date: 2 years or 1? Who raises the year-2 invoice? | AA sub covers the full contract (2028-11-19); invoice year 1. Year 2 out of scope, noted |
| P3 | Discount > 25% ⇒ `Discount_Approval__c` = Approved | opp | **Lumen** | "Before the deal is booked", so it was closed too early | Hard block, not overridable |
| P4 | Never edit a sent invoice: credit in full + reissue | Kleer | n/a now | Matters when a deal changes after billing (a Halden-style #19 arriving *after* the invoice) | Deal changed after its invoice was sent ⇒ flag for Maja, never auto-credit |
| P5 | ENT ≥ 25 licences (product minimum) | product | none (Wavecrest 28) | | Cheap hard check |
| X1 | Stage is Closed Won *now* | current opp | **Polar Bear** | Reopened after side effects were created? | Withdrawn: delete the Kleer draft if one exists; a sent invoice or Stripe charge needs a human |
| X2 | Workspace resolvable: linked WS, or exactly one unlinked WS on the account's domain, or none (then create) | AA | **Helix** (2 candidates) | Auto-link a self-service workspace? | Auto-link when there's exactly one domain match (Kessler, Corvid). Two or more ⇒ human picks |
| X3 | Existing card has a valid payment method (Stripe deals) | Stripe | **Sable & Finch** | | Block before charging; tell Tom and the rep |
| X4 | Start date in the past | opp, clock | Quill (1 Oct); with today's real clock, most deals | Bill from the contract start? | Bill the contract period as signed, invoice dated today; AA status from the dates |

---

## 4. Voices

| Who | Wants | Conflicts with |
|---|---|---|
| **Maja** (billing) | To see every invoice before it goes out. POs and VAT sorted before close | Priya (fix after close), Kim (no 50 clicks) |
| **Kim** (RevOps) | No manual click-through. Something she can trust. Not to be the relay for problems | Maja's per-invoice review, if every deal needs a click |
| **Priya** (AE) | No new forms before close. To see what happened to her deal | Maja (wants data before close) |
| **Hannah** (RM) | Send the invoice to long-standing customers, sort the PO later | R3, Maja |
| **Lea** (CSM) | Workspace live on the start date, invoice or not | Tom |
| **Tom** (credit) | No Enterprise access before we can bill. To be told about failed card payments | Lea |
| **Alex** (AE) | One message a day, not pings | Your plan's "Slack at every state change" |
| **Johan** (customer) | Never charged by card after signing an invoice deal | Nothing. Nordlys is literally his company |

What your plan **serves**:

- **Maja, strongly**: a queue, a per-deal check list, an approve gate.
- **Kim, partly**: copying goes away and the logged transitions build trust.
  But one Approve per deal is still 17 clicks a week. A bulk "approve all
  passing" would help.
- **Johan**: never double-bill plus R7.
- **Priya, partly**: Slack tells her what's wrong.

What it **ignores or works against**:

- **Lea.** "Stall onboarding" on a missing PO is the opposite of what she asked
  for.
- **Alex.** Every state change is about 18 deals × ~6 transitions ≈ 100
  messages this week.
- **Tom.** Card failures (Sable & Finch) aren't routed to him.
- **Hannah.** Her exemption is still undecided.
- **Priya's real ask, visibility**, is better served by **writing status back to
  Salesforce** (`Subscription_ID__c`, `Invoice_Number__c`, plus e.g.
  `Handoff_Status__c`) than by Slack. Your plan doesn't write back at all, and
  the Home page already counts "not invoiced" from `Invoice_Number__c`.

---

## 5. Gaps and risks in your plan (blunt)

1. **"Admin app is the source of truth for revenue reporting" isn't
   supported.** AA subscriptions have plan, seats and dates, with **no price,
   amount or currency**. You can't get ARR or collected revenue from them.
   Collected revenue lives in Kleer (`paid`) and Stripe
   (`latest_invoice_status`). ARR has to come from SF line items, and `Amount`
   is wrong for ARR on 3 deals. **Recommendation:** drop revenue reporting from
   this case, or reword it to "AA is the source of truth for *entitlement*
   (who has what, until when)".
2. **The idempotency story has nothing to bite on in the seed.** No
   duplicates, no out-of-order events, no unknown IDs. Build it (it's cheap),
   but prove it with a *Clear sent → Send all* replay plus synthetic events in
   unit tests, and don't over-invest.
3. **"Re-evaluate whenever Salesforce updates it" won't fire.** PATCHing an
   opportunity in the mock doesn't publish an event, and account fields never
   do. Without a **Re-check** button (or a periodic re-fetch), a stalled deal
   stays stalled after the rep fixes it. This is the single biggest functional
   gap.
4. **Evaluate current state, not snapshots.** Re-fetch on every event (see §2).
   Otherwise the Halden #10 snapshot invoices 30 licences.
5. **The state machine is too linear for this week.** It doesn't model:
   - add-on as an update (R6, Halden)
   - upgrades that must end an old subscription (R7, Nordlys and Sable)
   - renewal (Okapi)
   - multi-year (Torvik)
   - reopen after side effects (Polar Bear: delete the Kleer draft; a sent
     invoice needs a credit; the Stripe mock has **no refund API**)
   - changes after billing (P4, credit + reissue)
   - a card charge that fails (`past_due`)

   **Suggestion:** keep a small state machine (`received → blocked | ready →
   approved → executing → done | needs_attention | withdrawn`), and have the
   rules engine produce an **action plan** per deal (e.g. "link WS-2207",
   "PATCH SUB-502 seats 95", "Stripe sub_1PxNordlys cancel_at_period_end",
   "Kleer invoice 2 lines"). Approve executes the plan step by step, and each
   step is recorded in a ledger keyed `oppId:step`. That ledger *is* your
   double-billing guard, and finance sees exactly what will happen before
   clicking.
6. **Approve couples provisioning and billing.** Lea and Tom disagree about
   exactly this, and Kessler (start 1 Dec, PO missing) is the test case. You
   need to pick a side; see the decisions list.
7. **"Continue anyway" needs limits.** Overriding R2, R4, P3, X1 or a licence
   mismatch creates the errors the README lists (wrong VAT, wrong counts,
   unapproved discounts). Allow override on **R3 only** (and maybe the
   workspace choice).
8. **Slack at every state change is noise** (Alex, Kim). Proposed instead:
   - DM the person who can fix it, once, when a deal blocks on them
   - one #finance-billing post per approval or failure
   - optionally a daily digest per person
9. **Interval reminders inside `next dev` are fragile.** A module-scope
   `setInterval` gets duplicated by HMR and multiple workers. Use a manual
   "Run reminders" trigger with a `lastRemindedAt` throttle in `db.app`. If you
   want automatic, poll from the open page. No background process.
10. **Kleer's double-billing guard needs two lookups.** Search
    `findInvoices({ foreignId: oppId })` before creating an invoice, *and*
    dedupe the Kleer **customer**: account `Kleer_Customer_Number__c`, then
    VAT number, never name. Write the customer number back to the SF account.
    Otherwise every re-run creates another customer.
11. **Stripe keys must be deterministic per deal and step**, e.g.
    `ho:${oppId}:stripe-sub:v1`. A changed body under the same key returns
    `idempotency_key_in_use`. Treat that as "deal changed after charge, needs a
    human", not as an error to retry. Failed requests aren't stored, so retrying
    a failure with the same key is safe.
12. **DB pitfall: `updateDb` is read-modify-write.** Calling a connector
    *inside* an `updateDb` callback makes the mock's own write get overwritten
    when the callback returns. Always call connectors first, then record the
    result. Concurrent webhooks aren't an issue with Dev tools (it's
    sequential), but a per-deal lock is cheap insurance.
13. **The request log is capped at 500 entries.** The E2E duplicate check
    should query the systems themselves (Kleer invoices by `foreignId`, Stripe
    subs by metadata, AA subs by account), not only the log.
14. **The clock isn't frozen.** Mock "today" is `max(real date, 6 Nov 2026)`.
    Today it's **28 Nov 2026**, so most start dates are already past, Kleer's
    default invoice date is 28 Nov, and reviewers will run it later still.
    Always pass explicit dates, and derive Scheduled/Active from `clock.today()`.
15. **Scope vs 3–4 hours.** You have webhook, state machine, both billing
    paths, R6/R7, reopen handling, Slack routing, reminders and revenue
    reporting. Realistically: slice 1 (below) plus executing the action plan
    for the **plain** cases (new + Kleer, new + Stripe, R7 for Nordlys).
    Leave add-on proration, renewal, multi-year year 2, Polar Bear compensation
    and reporting as "next" in SUBMISSION.md.
16. **No Salesforce write-back** in the plan. This is cheap and serves Priya,
    Kim and the existing Home page stats.
17. **Card deals charge on create.** For Stripe, "Approve" = an immediate
    charge, so X3 (card valid) has to pass first. Sable & Finch would come back
    `past_due` and nobody would tell Tom.
18. **Slack recipients.** Map the opp `OwnerId` → SF user email →
    `lookupUserByEmail`. The Integration User has no Slack account
    (`users_not_found`). New customers have no CSM. Decide the fallback
    (#finance-billing, not Kim, since she doesn't want to be the relay).

---

## 6. Decisions I need from you

These are the questions to settle before slice 1. Each has a suggested default
in §3.

1. **R3 and provisioning:** missing PO blocks the invoice only (Lea), or the
   invoice and the subscription (Tom)?
2. **R3 exemption for long-standing customers:** allow it, and what counts as
   "long-standing"? (No effect this week.)
3. **Override scope:** "Continue anyway" on R3 only?
4. **R2 FX:** use pricebook-implied rates and net first-year amount?
5. **R4:** billing email = `Invoice_Email__c` only? VAT = format check per
   country?
6. **Maris:** bill in the deal currency (EUR), or block until the account
   currency is fixed?
7. **Corvid:** block on header/line mismatch, or trust the line item (8)?
8. **R6 proration:** inclusive days / 365, and rounding on the unit price or
   the total?
9. **Renewal (Okapi):** new AA subscription from 1 Dec, or extend SUB-503?
10. **R7 for Sable & Finch:** cancel the 5-seat sub and create 25, or update
    the quantity 5 → 25? (The card is expired either way.)
11. **Workspaces:** auto-link a single domain match; a human picks for Helix?
12. **Kleer:** does Approve create a draft and *send* it (Approve = Maja's
    review), or only create a draft?
13. **Slack:** notify on blocks and failures only, plus one finance post per
    approval, instead of every state change?
14. **Revenue reporting:** drop it, or redefine it as entitlement?
15. **Write-back:** add `Subscription_ID__c`, `Invoice_Number__c` and a status
    field to the SF opportunity?

---

## 7. Proposed slice 1 (waiting for your approval)

These are your five steps, adjusted for the findings above.

1. **Webhook + persistence.** `POST /api/webhooks/salesforce` dedupes on
   `replayId`, stores an event log in `db.app.handoff`, re-fetches the
   opportunity and account, and re-evaluates. Each deal record holds its state
   and a transition log (`at`, `from`, `to`, `reason`, `replayId`). A server
   action re-checks one deal or all deals from Salesforce (no event needed).
2. **Rules engine.** Pure functions `evaluate(context) → { checks[], verdict,
   plan[] }` in `src/lib/handoff/rules.ts`. Vitest runs it against the real
   seed deals: Vantera R2, Alpenblick R4, Arcadia VAT, Kessler R3, Lumen P3,
   Corvid R8, Helix X2, Polar Bear X1, Nordlys/Sable R7, Halden R6, Fjordline
   ONB, Torvik P2, Brightwell clean. Synthetic tests cover duplicate, stale and
   out-of-order events.
3. **Slack notifier** through the connector. It resolves owner → Slack ID and
   returns `{ ok, error }` instead of throwing. Failures are stored on the deal
   and shown in the UI. Tested with a bad channel (`channel_not_found`) and an
   unknown email (`users_not_found`).
4. **"Your app" page.** A deal list with state, failing checks (with
   who-can-fix), and the planned actions. **Approve** executes the plan for
   the plain cases (create/link WS → AA sub → Kleer customer + draft, or Stripe
   customer + sub with an idempotency key → write back to SF). **Stall** and
   **Continue anyway** (with a reason) apply to R3 only. **Re-check** re-reads
   Salesforce.
5. **E2E check.** A Vitest test does reset → replay 21 events → replay them
   again → approve every ready deal → approve again. It asserts the verdicts
   in §1 and that each deal has at most 1 AA sub, 1 Kleer invoice and 1 Stripe
   sub (queried from the systems, not the log). Then I repeat it by hand
   through Dev tools.
