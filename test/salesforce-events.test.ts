/**
 * The mock Salesforce publishes events on PATCH, the way docs/apis.md
 * describes (a mock change for this case, see SUBMISSION.md).
 */
import { describe, expect, it } from 'vitest';
import { salesforce } from '@/lib/connectors';

const LINDQVIST = '006Wb0000000bXoAAF'; // Proposal, not won
const KESSLER = '006Wb0000000lqRAAK'; // Closed Won, PO missing

async function newEvents() {
  return (await salesforce.listEvents(21)).events;
}

describe('Salesforce events on PATCH', () => {
  it('publishes closed_won when a deal moves into Closed Won, and marks it won', async () => {
    await salesforce.updateOpportunity(LINDQVIST, { StageName: 'Closed Won' });
    const [event, ...rest] = await newEvents();
    expect(rest).toHaveLength(0);
    expect(event).toMatchObject({
      replayId: 22,
      type: 'opportunity.closed_won',
      opportunityId: LINDQVIST,
      changedFields: ['StageName'],
    });
    expect(event.opportunity).toMatchObject({
      StageName: 'Closed Won',
      IsWon: true,
      IsClosed: true,
    });
    expect(await salesforce.getOpportunity(LINDQVIST)).toMatchObject({ IsWon: true });
  });

  it('publishes updated when a won deal is edited, with only the changed fields', async () => {
    await salesforce.updateOpportunity(KESSLER, {
      PO_Number__c: 'PO-1001',
      Plan__c: 'ENT', // unchanged, so not listed
    });
    const [event] = await newEvents();
    expect(event).toMatchObject({ type: 'opportunity.updated', changedFields: ['PO_Number__c'] });
    expect(event.opportunity.PO_Number__c).toBe('PO-1001');
  });

  it('publishes reopened when a won deal leaves Closed Won', async () => {
    await salesforce.updateOpportunity(KESSLER, { StageName: 'Negotiation' });
    const [event] = await newEvents();
    expect(event.type).toBe('opportunity.reopened');
    expect(event.opportunity).toMatchObject({ IsWon: false, IsClosed: false });
  });

  it('publishes nothing when no value changes', async () => {
    await salesforce.updateOpportunity(KESSLER, { StageName: 'Closed Won', PO_Number__c: null });
    expect(await newEvents()).toHaveLength(0);
  });

  it('publishes nothing for edits to a deal that is not won', async () => {
    await salesforce.updateOpportunity(LINDQVIST, { Amount: 150000 });
    expect(await newEvents()).toHaveLength(0);
  });

  it('numbers events in order, after the seeded ones', async () => {
    await salesforce.updateOpportunity(KESSLER, { PO_Number__c: 'A' });
    await salesforce.updateOpportunity(KESSLER, { PO_Number__c: 'B' });
    expect((await newEvents()).map((e) => e.replayId)).toEqual([22, 23]);
  });
});
