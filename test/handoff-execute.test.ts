/**
 * Finance acts, the app sets up and bills, and never twice. Each test starts
 * from this week's seed, replays the 21 events, then checks the systems
 * themselves (not the app's own records) for duplicates.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

// Each test replays the whole week through every system: give it time.
vi.setConfig({ testTimeout: 60_000 });

import { adminApp, kleer, salesforce, slack, stripe } from '@/lib/connectors';
import { approveDeal, decideOnPo } from '@/lib/handoff/execute';
import { ingestEvent, recheckAll } from '@/lib/handoff/ingest';
import { postSafely } from '@/lib/handoff/slack';
import { readHandoff, updateHandoff } from '@/lib/handoff/store';

const KESSLER = '006Wb0000000lqRAAK';
const KESSLER_ACCOUNT = '001Wb0000000XQMAAD';
const NORDLYS = '006Wb0000000hizAAI';
const HALDEN_ADD_ON = '006Wb0000000nuAAAL';
const BRIGHTWELL = '006Wb0000000jmiAAJ';
const READY = [
  NORDLYS,
  BRIGHTWELL,
  HALDEN_ADD_ON,
  '006Wb0000000u5LAAO', // Fjordline
  '006Wb00000012KFAAS', // Torvik
  '006Wb00000016RhAAU', // Okapi renewal
  '006Wb00000018VQAAV', // Quill & Ink
  '006Wb0000001GkKAAZ', // Wavecrest
];

afterEach(() => {
  vi.restoreAllMocks();
});

/** Delivers every event not yet delivered, like Dev tools' Send all. */
async function sendEvents(after = 0) {
  for (const event of (await salesforce.listEvents(after)).events) await ingestEvent(event);
}

/** Delivers the events published since the seed (PATCHes in the test). */
const sendNewEvents = () => sendEvents(21);

async function invoicesFor(opportunityId: string) {
  return (await kleer.findInvoices({ foreignId: opportunityId })).filter(
    (i) => i.type === 'invoice',
  );
}

async function stripeSubsFor(opportunityId: string) {
  return (await stripe.listSubscriptions()).filter(
    (s) => s.metadata.salesforce_opportunity_id === opportunityId,
  );
}

async function subscriptionsOn(accountId: string) {
  return adminApp.listSubscriptions({ salesforceAccountId: accountId });
}

const state = (id: string) => readHandoff().deals[id]?.state;
const slackLog = (id: string) => readHandoff().deals[id]?.slack.log ?? [];

describe('approving the deals that are ready', () => {
  it('sets up and bills all 8, exactly once, however often it is repeated', async () => {
    await sendEvents();
    for (const id of READY) expect((await approveDeal(id)).ok, id).toBe(true);
    // Everything again: approve, redeliver all events, re-check all.
    for (const id of READY) expect((await approveDeal(id)).ok).toBe(false);
    await updateHandoff((h) => {
      h.processedReplayIds = [];
    });
    await sendEvents();
    await recheckAll();

    for (const id of READY) {
      expect(state(id), id).toBe('done');
      const billed = (await invoicesFor(id)).length + (await stripeSubsFor(id)).length;
      expect(billed, id).toBe(1);
    }
    const created = (await adminApp.listSubscriptions()).filter((s) => s.createdBy === 'api');
    // Every ready deal creates one, except Halden's add-on, which updates SUB-502.
    expect(created).toHaveLength(7);
  });

  it('Nordlys: invoice sent with Swedish VAT, card subscription stopped, links written back', async () => {
    await sendEvents();
    await approveDeal(NORDLYS);
    const [invoice] = await invoicesFor(NORDLYS);
    expect(invoice).toMatchObject({ status: 'sent', vatRate: 25, netAmount: 432000 });
    expect(await adminApp.getSubscription('SUB-501')).toMatchObject({
      autoRenew: false,
      status: 'Ended',
    });
    expect(await stripe.getSubscription('sub_1PxNordlys7Hq2Lw')).toMatchObject({
      cancel_at_period_end: true,
    });
    const deal = await salesforce.getOpportunity(NORDLYS);
    expect(deal.Invoice_Number__c).toBe(invoice.invoiceNumber);
    const subscription = await adminApp.getSubscription(deal.Subscription_ID__c as string);
    expect(subscription).toMatchObject({
      plan: 'ENT',
      seats: 120,
      billingSystem: 'Kleer',
      billingReference: invoice.invoiceNumber,
    });
    expect((await adminApp.getWorkspace('WS-1001')).plan).toBe('Enterprise');
    const account = await salesforce.getAccount('001Wb0000000TIuAAB');
    expect(account.Kleer_Customer_Number__c).toBe(invoice.customerNumber);
  });

  it('Halden add-on: SUB-502 grows to 95 seats and keeps its original billing reference', async () => {
    await sendEvents();
    await approveDeal(HALDEN_ADD_ON);
    expect(await adminApp.getSubscription('SUB-502')).toMatchObject({
      seats: 95,
      billingReference: '2026-0142',
    });
    const [invoice] = await invoicesFor(HALDEN_ADD_ON);
    expect(invoice).toMatchObject({
      netAmount: 3134.48,
      poNumber: 'PO-7781',
      customerNumber: '1042',
    });
  });

  it('a blocked deal cannot be approved', async () => {
    await sendEvents();
    const result = await approveDeal('006Wb0000000pxtAAM'); // Vantera, card over the limit
    expect(result.ok).toBe(false);
    expect(await stripeSubsFor('006Wb0000000pxtAAM')).toHaveLength(0);
  });

  it('tells #closed-won in the deal’s thread and #finance-billing', async () => {
    await sendEvents();
    await approveDeal(NORDLYS);
    const log = slackLog(NORDLYS);
    expect(log.every((m) => m.ok)).toBe(true);
    const approved = log.filter((m) => m.text.startsWith('✅'));
    expect(approved.map((m) => m.channel)).toEqual(['#closed-won', '#finance-billing']);
    expect(approved[0].text).toContain('<@U04LEAFSCH>'); // Lea, the account's CSM
    expect(approved[0].text).toContain('<@U04SAMLIND>'); // Sam, the deal owner
    const thread = readHandoff().deals[NORDLYS].slack.threadTs;
    const messages = await slack.history('C04CLOSEDW');
    expect(messages.find((m) => m.threadTs === thread && m.text.startsWith('✅'))).toBeTruthy();
  });
});

describe('Kessler: missing PO, finance decides', () => {
  it('starts onboarding now; the PO update sends the invoice once', async () => {
    await sendEvents();
    expect(state(KESSLER)).toBe('po_missing');
    expect((await decideOnPo(KESSLER, 'onboard', 'Kickoff booked for 1 Dec')).ok).toBe(true);

    // Onboarding is set up, billing is not.
    expect(state(KESSLER)).toBe('approved_waiting_po');
    const [subscription] = await subscriptionsOn(KESSLER_ACCOUNT);
    expect(subscription).toMatchObject({
      workspaceId: 'WS-2207',
      seats: 80,
      billingReference: null,
    });
    expect(await invoicesFor(KESSLER)).toHaveLength(0);
    expect(slackLog(KESSLER).some((m) => m.text.startsWith('▶️'))).toBe(true);

    // The rep adds the PO; Salesforce publishes it; the invoice goes out.
    await salesforce.updateOpportunity(KESSLER, { PO_Number__c: 'PO-4711' });
    await sendNewEvents();
    expect(state(KESSLER)).toBe('done');
    const [invoice, ...more] = await invoicesFor(KESSLER);
    expect(more).toHaveLength(0);
    expect(invoice).toMatchObject({ status: 'sent', poNumber: 'PO-4711', netAmount: 26496 });
    expect(await subscriptionsOn(KESSLER_ACCOUNT)).toHaveLength(1);
    expect((await adminApp.getSubscription(subscription.id)).billingReference).toBe(
      invoice.invoiceNumber,
    );
    const po = slackLog(KESSLER).filter((m) => m.text.startsWith('📨'));
    expect(po.map((m) => m.channel)).toEqual(['#finance-billing', '#closed-won']);
    expect(po[0].text).toContain('PO PO-4711 arrived');
    expect(po[1].text).toContain('onboarding can continue');

    // Duplicates of everything change nothing.
    await updateHandoff((h) => {
      h.processedReplayIds = [];
    });
    await sendEvents();
    await recheckAll();
    expect(await invoicesFor(KESSLER)).toHaveLength(1);
    expect(await subscriptionsOn(KESSLER_ACCOUNT)).toHaveLength(1);
  });

  it('stalls onboarding; the PO update sets up and bills, once', async () => {
    await sendEvents();
    await decideOnPo(KESSLER, 'stall', 'Customer asked to wait');
    expect(await subscriptionsOn(KESSLER_ACCOUNT)).toHaveLength(0);
    await salesforce.updateOpportunity(KESSLER, { PO_Number__c: 'PO-4711' });
    await sendNewEvents();
    await recheckAll();
    expect(state(KESSLER)).toBe('done');
    expect(await subscriptionsOn(KESSLER_ACCOUNT)).toHaveLength(1);
    expect(await invoicesFor(KESSLER)).toHaveLength(1);
    const thread = slackLog(KESSLER).find(
      (m) => m.channel === '#closed-won' && m.text.startsWith('📨'),
    );
    expect(thread?.text).toContain('onboarding can start now');
  });

  it('needs a reason', async () => {
    await sendEvents();
    expect((await decideOnPo(KESSLER, 'onboard', '  ')).ok).toBe(false);
    expect(state(KESSLER)).toBe('po_missing');
  });

  it('goes back to finance when billing data changes after the decision', async () => {
    await sendEvents();
    await decideOnPo(KESSLER, 'stall', 'Customer asked to wait');
    await salesforce.updateOpportunity(KESSLER, { Discount__c: 10 });
    await sendNewEvents();
    const deal = readHandoff().deals[KESSLER];
    expect(deal.approval).toBeNull();
    expect(deal.state).toBe('blocked'); // the line item still says 8%
    expect(deal.transitions.at(-1)?.reason).toContain('back to finance');
    expect(slackLog(KESSLER).some((m) => m.text.startsWith('↩️'))).toBe(true);
    await salesforce.updateOpportunity(KESSLER, { PO_Number__c: 'PO-4711' });
    await sendNewEvents();
    expect(await invoicesFor(KESSLER)).toHaveLength(0);
  });
});

describe('failures', () => {
  it('a failed step stops the run; approving again resumes without a second invoice', async () => {
    await sendEvents();
    vi.spyOn(kleer, 'sendInvoice').mockRejectedValueOnce(new Error('Kleer is down'));
    const first = await approveDeal(NORDLYS);
    expect(first).toMatchObject({ ok: false });
    expect(state(NORDLYS)).toBe('failed');
    expect(await invoicesFor(NORDLYS)).toMatchObject([{ status: 'draft' }]);

    expect((await approveDeal(NORDLYS)).ok).toBe(true);
    expect(state(NORDLYS)).toBe('done');
    expect(await invoicesFor(NORDLYS)).toMatchObject([{ status: 'sent' }]);
  });

  it('Slack answering ok:false is recorded on the deal, and billing still happens', async () => {
    await sendEvents();
    const result = await postSafely('#no-such-channel', 'Hello');
    expect(result).toMatchObject({ ok: false, error: 'channel_not_found' });

    const real = slack.postMessage;
    vi.spyOn(slack, 'postMessage').mockImplementation((input) =>
      real({ ...input, channel: '#no-such-channel' }),
    );
    expect((await approveDeal(BRIGHTWELL)).ok).toBe(true);
    expect(state(BRIGHTWELL)).toBe('done');
    const failed = slackLog(BRIGHTWELL).filter((m) => !m.ok);
    expect(failed.length).toBeGreaterThan(0);
    expect(failed[0].error).toBe('channel_not_found');
  });

  it('even if the app loses its own records, approving again finds what exists', async () => {
    await sendEvents();
    await approveDeal(BRIGHTWELL);
    updateHandoff((h) => {
      const deal = h.deals[BRIGHTWELL];
      deal.steps = {};
      deal.approval = null;
      deal.state = 'ready';
    });
    await approveDeal(BRIGHTWELL);
    expect(await stripeSubsFor(BRIGHTWELL)).toHaveLength(1);
    expect(
      (await stripe.findCustomers()).filter((c) => c.name === 'Brightwell Health Inc.'),
    ).toHaveLength(1);
  });
});
