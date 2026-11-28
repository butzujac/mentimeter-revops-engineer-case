/**
 * PO reminders (D15, D20) and the duplicate check, on Kessler, the one deal
 * this week that closed without its required PO (contract starts 1 Dec).
 */
import { describe, expect, it, vi } from 'vitest';
import { kleer, salesforce } from '@/lib/connectors';
import { approveDeal, decideOnPo } from '@/lib/handoff/execute';
import { ingestEvent } from '@/lib/handoff/ingest';
import { checkIntegrity } from '@/lib/handoff/integrity';
import { runReminders, setOnboarding } from '@/lib/handoff/reminders';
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
    const sentOn = async (day: string) => (await runReminders(day)).po;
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
    const { plans } = await runReminders('2026-11-28');
    expect(plans.filter((p) => p.kind === 'po')).toHaveLength(0);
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

describe('rep fixes in Salesforce reach finance', () => {
  const lastFinance = (id: string) =>
    readHandoff()
      .deals[id].slack.log.filter((m) => m.channel === '#finance-billing')
      .at(-1)?.text ?? '';

  it('the PO arriving on an undecided deal tells #finance-billing it can approve', async () => {
    await sendEvents();
    await salesforce.updateOpportunity(KESSLER, { PO_Number__c: 'PO-4711' });
    await sendEvents(21);
    expect(readHandoff().deals[KESSLER].state).toBe('ready');
    expect(lastFinance(KESSLER)).toContain('is ready to approve');
    expect(lastFinance(KESSLER)).toContain('PO number: PO PO-4711');
  });

  it('account fixes publish events too: Alpenblick gets an invoice email and VAT number', async () => {
    const DEAL = '006Wb0000000s1cAAN';
    await sendEvents();
    const blocked = readHandoff().deals[DEAL].slack.log[0].text;
    expect(blocked).toContain('→ fix in Account › VAT_Number__c');
    expect(blocked).toContain('Salesforce is the source of truth');

    await salesforce.updateAccount('001Wb0000000dbXAAG', {
      Invoice_Email__c: 'rechnung@alpenblick.example',
    });
    await sendEvents(21);
    expect(readHandoff().deals[DEAL].state).toBe('blocked'); // VAT still missing
    await salesforce.updateAccount('001Wb0000000dbXAAG', { VAT_Number__c: 'DE123456789' });
    await sendEvents(22);
    expect(readHandoff().deals[DEAL].state).toBe('ready');
    expect(lastFinance(DEAL)).toContain('VAT number');
  });

  it('a rep settling conflicting values (Corvid: 8 licences, not 10) makes it ready', async () => {
    const DEAL = '006Wb0000000w94AAP';
    await sendEvents();
    await salesforce.updateOpportunity(DEAL, { Number_of_Licenses__c: 8 });
    await sendEvents(21);
    expect(readHandoff().deals[DEAL].state).toBe('ready');
    expect(lastFinance(DEAL)).toContain('Licence count fixed');
  });
});

describe('onboarding reminders', () => {
  const NORDLYS = '006Wb0000000hizAAI'; // starts 15 Nov, CSM Lea Fischer
  const BRIGHTWELL = '006Wb0000000jmiAAJ'; // starts 4 Nov, no CSM
  const onboardingLog = (id: string) =>
    readHandoff().deals[id].slack.log.filter((m) => m.text.includes('Onboarding reminder'));

  it('remind the CSM in the deal thread once set up; none for add-ons or renewals', async () => {
    await sendEvents();
    for (const id of [NORDLYS, BRIGHTWELL, '006Wb0000000nuAAAL', '006Wb00000016RhAAU']) {
      await approveDeal(id);
    }
    const result = await runReminders('2026-11-10');
    expect(result.onboarding).toBe(2); // Halden add-on and Okapi renewal are existing customers
    const [nordlys] = onboardingLog(NORDLYS);
    expect(nordlys.channel).toBe('#closed-won');
    expect(nordlys.text).toContain('<@U04LEAFSCH>');
    expect(nordlys.text).toContain('in 5 days');
    expect(onboardingLog(BRIGHTWELL)[0].text).toContain('No CSM is named');
  });

  it('a delay pauses reminders until its date; marking started stops them', async () => {
    await sendEvents();
    await approveDeal(NORDLYS);
    await runReminders('2026-11-10');
    expect((await setOnboarding(NORDLYS, 'delay', '2099-01-01', ' ')).ok).toBe(false);
    await setOnboarding(NORDLYS, 'delay', '2099-01-10', 'Customer IT freeze');
    expect((await runReminders('2099-01-05')).onboarding).toBe(0);
    expect((await runReminders('2099-01-10')).onboarding).toBe(1);
    await setOnboarding(NORDLYS, 'start', null, 'Kickoff held');
    expect((await runReminders('2099-01-20')).onboarding).toBe(0);
    const texts = readHandoff().deals[NORDLYS].slack.log.map((m) => m.text);
    expect(texts.some((t) => t.startsWith('⏳ Onboarding delayed'))).toBe(true);
    expect(texts.some((t) => t.startsWith('🚀 Onboarding started: Kickoff held'))).toBe(true);
  });
});

describe('blocked-deal reminders', () => {
  const ARCADIA = '006Wb0000001CcsAAX'; // starts 1 Dec, malformed VAT number
  const LUMEN = '006Wb0000000yCnAAQ'; // starts 1 Dec, discount pending: Deal Desk
  const log = (id: string) => readHandoff().deals[id].slack.log;

  it('remind the rep in the thread until fixed; finance hears after the start date', async () => {
    await sendEvents();
    await runReminders('2026-11-20');
    const [first] = log(ARCADIA).filter((m) => m.text.startsWith('🔁'));
    expect(first.channel).toBe('#closed-won');
    expect(first.text).toContain('<@U04NOORHDD>');
    expect(first.text).toContain('→ fix in Account › VAT_Number__c');
    expect(log(LUMEN).find((m) => m.text.startsWith('🔁'))?.text).toContain('#deal-desk');

    expect((await runReminders('2026-11-20')).blocked).toBe(0); // throttled
    await runReminders('2026-12-02');
    expect(log(ARCADIA).at(-1)).toMatchObject({ channel: '#finance-billing' });
    expect(log(ARCADIA).at(-1)?.text).toContain('still blocked');
  });

  it('stop once the deal is fixed', async () => {
    await sendEvents();
    await salesforce.updateAccount('001Wb0000000yCnAAQ', { VAT_Number__c: 'FR12345678901' });
    await sendEvents(21);
    expect(readHandoff().deals[ARCADIA].state).toBe('ready');
    const { plans } = await runReminders('2026-11-20');
    expect(plans.some((p) => p.opportunityId === ARCADIA)).toBe(false);
  });
});
