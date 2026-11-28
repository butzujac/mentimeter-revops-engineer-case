/**
 * The webhook turns Salesforce events into hand-off state, idempotently and
 * from Salesforce's current data. Runs against this week's seeded events.
 */
import { describe, expect, it } from 'vitest';
import { POST } from '@/app/api/webhooks/salesforce/route';
import { salesforce } from '@/lib/connectors';
import { ingestEvent, recheckDeal } from '@/lib/handoff/ingest';
import { readHandoff } from '@/lib/handoff/store';
import type { SalesforceEvent } from '@/lib/systems/types';

const HALDEN_ADD_ON = '006Wb0000000nuAAAL';
const POLAR_BEAR = '006Wb0000001EgbAAY';
const KESSLER = '006Wb0000000lqRAAK';

function countStates(deals: { state: string }[]) {
  const counts: Record<string, number> = {};
  for (const d of deals) counts[d.state] = (counts[d.state] ?? 0) + 1;
  return counts;
}

async function seededEvents() {
  return (await salesforce.listEvents()).events;
}

async function sendAll(events: SalesforceEvent[]) {
  const outcomes = [];
  for (const event of events) outcomes.push((await ingestEvent(event)).outcome);
  return outcomes;
}

describe('ingesting this week’s events', () => {
  it('tracks all 18 deals from the 21 events', async () => {
    const outcomes = await sendAll(await seededEvents());
    expect(outcomes.every((o) => o === 'processed')).toBe(true);
    const deals = Object.values(readHandoff().deals);
    expect(deals).toHaveLength(18);
    expect(countStates(deals)).toEqual({ ready: 8, blocked: 8, po_missing: 1, withdrawn: 1 });
  });

  it('marks Polar Bear withdrawn, because it was reopened', async () => {
    await sendAll(await seededEvents());
    const deal = readHandoff().deals[POLAR_BEAR];
    expect(deal.state).toBe('withdrawn');
    expect(deal.events.map((e) => e.type)).toEqual([
      'opportunity.closed_won',
      'opportunity.reopened',
    ]);
  });

  it('uses Salesforce now, not the stale snapshot (Halden: 30 → 35 licences)', async () => {
    await sendAll(await seededEvents());
    const closedWon = readHandoff().deals[HALDEN_ADD_ON].events[0];
    expect(closedWon.replayId).toBe(10);
    expect(closedWon.stale).toContainEqual({
      field: 'Number_of_Licenses__c',
      snapshot: 30,
      current: 35,
    });
  });

  it('does nothing the second time the same events arrive', async () => {
    const events = await seededEvents();
    await sendAll(events);
    const before = readHandoff();
    const outcomes = await sendAll(events);
    expect(outcomes.every((o) => o === 'duplicate')).toBe(true);
    const after = readHandoff();
    expect(after.processedReplayIds).toEqual(before.processedReplayIds);
    expect(after.deals[KESSLER].events).toHaveLength(1);
    expect(after.deals[KESSLER].duplicateDeliveries).toBe(1);
    expect(after.deals[KESSLER].transitions).toEqual(before.deals[KESSLER].transitions);
  });

  it('ends in the same place when events arrive out of order', async () => {
    const events = await seededEvents();
    await sendAll([...events].reverse());
    const deals = readHandoff().deals;
    expect(deals[POLAR_BEAR].state).toBe('withdrawn');
    expect(deals[HALDEN_ADD_ON].events.map((e) => e.replayId)).toEqual([10, 19]);
    expect(countStates(Object.values(deals))).toEqual({
      ready: 8,
      blocked: 8,
      po_missing: 1,
      withdrawn: 1,
    });
  });
});

describe('live changes', () => {
  it('ignores the echo of the app’s own write-back to Salesforce', async () => {
    await sendAll(await seededEvents());
    await salesforce.updateOpportunity(KESSLER, { Invoice_Number__c: '2026-0999' });
    const [echo] = (await salesforce.listEvents(21)).events;
    expect((await ingestEvent(echo)).outcome).toBe('ignored_write_back');
    expect(readHandoff().deals[KESSLER].events.at(-1)?.outcome).toBe('ignored_write_back');
  });

  it('processes a rep’s edit published as an event (PO added to Kessler)', async () => {
    await sendAll(await seededEvents());
    await salesforce.updateOpportunity(KESSLER, { PO_Number__c: 'PO-4711' });
    const [event] = (await salesforce.listEvents(21)).events;
    expect((await ingestEvent(event)).outcome).toBe('processed');
    const kessler = readHandoff().deals[KESSLER];
    expect(kessler.events.map((e) => e.replayId)).toEqual([9, 22]);
    expect(kessler.transitions.map((t) => t.to)).toEqual(['po_missing', 'ready']);
  });

  it('picks up a change on re-check, without an event', async () => {
    await sendAll(await seededEvents());
    await salesforce.updateOpportunity(KESSLER, { StageName: 'Negotiation' });
    const deal = await recheckDeal(KESSLER);
    expect(deal.state).toBe('withdrawn');
    expect(deal.transitions.at(-1)?.reason).toBe(
      'Re-check: Not Closed Won any more: Salesforce says Negotiation',
    );
  });

  it('records an event for an opportunity Salesforce does not have', async () => {
    const [first] = await seededEvents();
    const ghost = { ...first, replayId: 999, opportunityId: '006GHOST' };
    expect((await ingestEvent(ghost)).state).toBe('unknown');
  });
});

describe('the webhook route', () => {
  const post = (body: unknown) =>
    POST(
      new Request('http://localhost/api/webhooks/salesforce', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );

  it('answers 200 with the outcome, then duplicate on redelivery', async () => {
    const [first] = await seededEvents();
    expect(await (await post(first)).json()).toMatchObject({ outcome: 'processed' });
    expect(await (await post(first)).json()).toMatchObject({ outcome: 'duplicate' });
  });

  it('rejects a body that is not an event with 400', async () => {
    expect((await post({ hello: 'world' })).status).toBe(400);
  });
});
