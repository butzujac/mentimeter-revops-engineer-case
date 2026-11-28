/**
 * PO reminders (D15, D20) and the duplicate check, on Kessler, the one deal
 * this week that closed without its required PO (contract starts 1 Dec).
 */
import { describe, expect, it, vi } from 'vitest';
import { kleer, salesforce } from '@/lib/connectors';
import { approveDeal, decideOnPo } from '@/lib/handoff/execute';
import { ingestEvent } from '@/lib/handoff/ingest';
import { checkIntegrity } from '@/lib/handoff/integrity';
import { runReminders } from '@/lib/handoff/reminders';
import { readHandoff } from '@/lib/handoff/store';

vi.setConfig({ testTimeout: 60_000 });

const KESSLER = '006Wb0000000lqRAAK';

async function sendEvents(after = 0) {
  for (const event of (await salesforce.listEvents(after)).events) await ingestEvent(event);
}

const reminders = () =>
  readHandoff().deals[KESSLER].slack.log.filter((m) => m.text.includes('PO reminder'));

describe('PO reminders', () => {
  it('every other day, daily in the last week, escalated after the start date', async () => {
    await sendEvents();
    const sentOn = async (day: string) => (await runReminders(day)).sent;
    expect(await sentOn('2026-11-18')).toBe(1); // 13 days out
    expect(await sentOn('2026-11-18')).toBe(0); // pressed again the same day
    expect(await sentOn('2026-11-19')).toBe(0); // every other day
    expect(await sentOn('2026-11-20')).toBe(1);
    expect(await sentOn('2026-11-21')).toBe(0);
    expect(await sentOn('2026-11-22')).toBe(1);
    expect(await sentOn('2026-11-24')).toBe(1); // 7 days out: daily from here
    expect(await sentOn('2026-11-25')).toBe(1);
    expect(await sentOn('2026-12-03')).toBe(1); // 2 days after the start

    const log = reminders();
    expect(log).toHaveLength(6);
    expect(log.every((m) => m.channel === '#finance-billing' && m.ok)).toBe(true);
    expect(log[0].text).toContain('<@U04ALEXBRG>'); // Alex, the deal owner
    expect(log[0].text).toContain('from Uwe Brandt'); // the billing contact
    expect(log.at(-1)?.text).toContain('🚨');
    expect(log.at(-1)?.text).toContain('<@U04MAJAEK0>'); // escalated to billing
  });

  it('says whether the customer is onboarding while the PO is missing', async () => {
    await sendEvents();
    await decideOnPo(KESSLER, 'onboard', 'Kickoff booked');
    await runReminders('2026-11-28');
    expect(reminders()[0].text).toContain('onboarding but not billed');
  });

  it('stops once the PO has arrived and the invoice is sent', async () => {
    await sendEvents();
    await decideOnPo(KESSLER, 'stall', 'Wait for the PO');
    await salesforce.updateOpportunity(KESSLER, { PO_Number__c: 'PO-4711' });
    await sendEvents(21);
    expect(readHandoff().deals[KESSLER].state).toBe('done');
    expect((await runReminders('2026-11-28')).plans).toHaveLength(0);
  });
});

describe('the duplicate check', () => {
  it('finds nothing after approving and replaying everything twice', async () => {
    await sendEvents();
    for (const deal of Object.values(readHandoff().deals)) {
      if (deal.state === 'ready') {
        await approveDeal(deal.opportunityId);
        await approveDeal(deal.opportunityId);
      }
    }
    const report = await checkIntegrity(Object.values(readHandoff().deals));
    expect(report.duplicates).toEqual([]);
    expect(report.invoices).toBe(7);
    expect(report.cardSubscriptions).toBe(1);
  });

  it('reports a second invoice for the same deal, read from Kleer', async () => {
    await sendEvents();
    await approveDeal('006Wb0000000hizAAI'); // Nordlys
    const [invoice] = await kleer.findInvoices({ foreignId: '006Wb0000000hizAAI' });
    await kleer.createInvoice({ ...invoice, customerNumber: invoice.customerNumber });
    const report = await checkIntegrity(Object.values(readHandoff().deals));
    expect(report.duplicates).toEqual(['Nordlys Energi - New Enterprise: 2 invoices in Kleer']);
  });
});
