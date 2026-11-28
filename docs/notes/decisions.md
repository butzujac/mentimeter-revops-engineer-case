# Decisions log

Each decision, the alternative considered, and why. Newest last. Open
questions waiting for a decision are listed in `audit.md` §6.

| # | Date | Decision | Alternative considered | Why |
|---|---|---|---|---|
| D1 | 2026-11-28 | Develop on Node 24 (the repo's `.nvmrc`) | Node 26, which was already installed and satisfies `engines >=22` | Match what the authors pinned and what reviewers will most likely run |
| D2 | 2026-11-28 | Audit the data, APIs and policy before writing feature code (`audit.md`) | Start from the plan and fix the data as it comes up | The case is graded on how messy data is handled. Several plan assumptions (duplicate/out-of-order events, PO updates arriving as events, admin app holding revenue) turned out not to hold |
| D3 | 2026-11-28 | Proposed: treat a Salesforce event as a trigger and always evaluate the deal's *current* state, re-fetched from Salesforce | Evaluate the event snapshot | Snapshots go stale (Halden #10 says 30 licences; it's 35). Re-fetching makes order and duplicates harmless. **Pending approval** |
