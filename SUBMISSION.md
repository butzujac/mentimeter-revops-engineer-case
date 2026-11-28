# Submission

Fill this in before you submit. Short is fine.

## What I built, and for whom

What does it do, and who uses it?

## Decisions

The choices that shaped it, and what you chose not to build. Where the rules,
the data or the people disagreed, what did you go with and why?

-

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

## Before it goes live

What would you ask the people involved first? Which of your decisions could
their answers change?

-

## How to try it

We'll run `npm install` and `npm run dev`. Where should we click, or what
should we run, to see it work on this week's deals? Anything else we need?

## What I'd do next

-

## Working with your AI tool

Your first prompt, pasted as you wrote it:

>

If you wanna include a larger part of your agent session, KUDOS! Just add an
export or a link here, or put the file in the repo.

Something your tool suggested or built that you changed or threw away, and
why:

Roughly where you spent your time:

## Video

Link:
