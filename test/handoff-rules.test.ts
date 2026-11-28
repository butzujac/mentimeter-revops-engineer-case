/**
 * Finance's billing rules against this week's real deals, messy ones
 * included. Expected verdicts are the ones in docs/notes/audit.md §1.
 */
import { describe, expect, it } from 'vitest';
import { salesforce } from '@/lib/connectors';
import { loadContext } from '@/lib/handoff/context';
import { type Evaluation, evaluate, type PlanStep } from '@/lib/handoff/rules';

const DEALS = {
  nordlys: '006Wb0000000hizAAI',
  brightwell: '006Wb0000000jmiAAJ',
  kessler: '006Wb0000000lqRAAK',
  haldenAddOn: '006Wb0000000nuAAAL',
  vantera: '006Wb0000000pxtAAM',
  alpenblick: '006Wb0000000s1cAAN',
  fjordline: '006Wb0000000u5LAAO',
  corvid: '006Wb0000000w94AAP',
  lumen: '006Wb0000000yCnAAQ',
  sable: '006Wb00000010GWAAR',
  torvik: '006Wb00000012KFAAS',
  maris: '006Wb00000014NyAAT',
  okapiRenewal: '006Wb00000016RhAAU',
  quill: '006Wb00000018VQAAV',
  helix: '006Wb0000001AZ9AAW',
  arcadia: '006Wb0000001CcsAAX',
  polarBear: '006Wb0000001EgbAAY',
  wavecrest: '006Wb0000001GkKAAZ',
} as const;

async function evaluateDeal(id: string): Promise<Evaluation> {
  const context = await loadContext(id);
  if (!context) throw new Error(`No deal ${id}`);
  return evaluate(context);
}

const failing = (e: Evaluation) => e.checks.filter((c) => c.status === 'fail').map((c) => c.id);
function step<T extends PlanStep['type']>(e: Evaluation, type: T) {
  return e.plan.find((s): s is Extract<PlanStep, { type: T }> => s.type === type);
}

describe('verdicts for this week’s 18 deals', () => {
  const expected: Record<keyof typeof DEALS, Evaluation['verdict']> = {
    nordlys: 'ready',
    brightwell: 'ready',
    kessler: 'po_missing',
    haldenAddOn: 'ready',
    vantera: 'blocked',
    alpenblick: 'blocked',
    fjordline: 'ready',
    corvid: 'blocked',
    lumen: 'blocked',
    sable: 'blocked',
    torvik: 'ready',
    maris: 'blocked',
    okapiRenewal: 'ready',
    quill: 'ready',
    helix: 'blocked',
    arcadia: 'blocked',
    polarBear: 'withdrawn',
    wavecrest: 'ready',
  };
  for (const [name, verdict] of Object.entries(expected)) {
    it(`${name} is ${verdict}`, async () => {
      const e = await evaluateDeal(DEALS[name as keyof typeof DEALS]);
      expect(e.verdict, e.headline).toBe(verdict);
    });
  }
});

describe('hard blocks: wrong or missing data in Salesforce', () => {
  it('Vantera: 122,400 EUR by card is over the 10,000 EUR limit (R2)', async () => {
    const e = await evaluateDeal(DEALS.vantera);
    expect(failing(e)).toEqual(['R2']);
    expect(e.checks.find((c) => c.id === 'R2')?.fixBy).toBe('deal_owner');
  });

  it('Alpenblick: no invoice email and no VAT number for a German customer (R4)', async () => {
    expect(failing(await evaluateDeal(DEALS.alpenblick))).toEqual(['R4-email', 'R4-vat']);
  });

  it('Arcadia: a VAT number is present but not a valid French one (R4)', async () => {
    const e = await evaluateDeal(DEALS.arcadia);
    expect(failing(e)).toEqual(['R4-vat']);
    expect(e.checks.find((c) => c.id === 'R4-vat')?.message).toContain('not a valid France');
  });

  it('Corvid: 10 licences on the deal, 8 on the line item (R8)', async () => {
    const e = await evaluateDeal(DEALS.corvid);
    expect(failing(e)).toEqual(['R8-licences']);
  });

  it('Lumen: 40% discount still pending Deal Desk approval, fixed by Deal Desk', async () => {
    const e = await evaluateDeal(DEALS.lumen);
    expect(failing(e)).toEqual(['P3']);
    expect(e.checks.find((c) => c.id === 'P3')?.fixBy).toBe('deal_desk');
  });

  it('Maris: deal in EUR, account in CHF (R8)', async () => {
    expect(failing(await evaluateDeal(DEALS.maris))).toEqual(['R8-currency']);
  });

  it('Sable & Finch: the card on file has expired', async () => {
    expect(failing(await evaluateDeal(DEALS.sable))).toEqual(['X3']);
  });

  it('Helix: two self-service workspaces match, a person must choose', async () => {
    const e = await evaluateDeal(DEALS.helix);
    expect(failing(e)).toEqual(['X2']);
    expect(e.checks.find((c) => c.id === 'X2')?.message).toContain('WS-2310');
  });

  it('a blocked deal has no plan, so nothing can be executed', async () => {
    expect((await evaluateDeal(DEALS.vantera)).plan).toEqual([]);
  });
});

describe('missing PO: the one block finance may override', () => {
  it('Kessler: R3 fails as a PO check, and the invoice is prepared but held', async () => {
    const e = await evaluateDeal(DEALS.kessler);
    expect(e.checks.filter((c) => c.status === 'fail').map((c) => [c.id, c.kind])).toEqual([
      ['R3', 'po'],
    ]);
    expect(step(e, 'kleer-invoice')).toMatchObject({ held: true, netAmount: 26496 });
  });

  it('Kessler: links the existing self-service workspace instead of creating one', async () => {
    const e = await evaluateDeal(DEALS.kessler);
    expect(step(e, 'workspace')).toMatchObject({ action: 'link', workspaceId: 'WS-2207' });
  });

  it('becomes ready when the rep adds the PO', async () => {
    await salesforce.updateOpportunity(DEALS.kessler, { PO_Number__c: 'PO-4711' });
    const e = await evaluateDeal(DEALS.kessler);
    expect(e.verdict).toBe('ready');
    expect(step(e, 'kleer-invoice')?.input.poNumber).toBe('PO-4711');
  });

  it('Halden: PO required and present goes the normal way', async () => {
    const e = await evaluateDeal(DEALS.haldenAddOn);
    expect(e.checks.find((c) => c.id === 'R3')).toMatchObject({ status: 'pass' });
    expect(step(e, 'kleer-invoice')).toMatchObject({ held: false });
    expect(step(e, 'kleer-invoice')?.input.poNumber).toBe('PO-7781');
  });
});

describe('plans for the deals that are ready', () => {
  it('Brightwell: new card customer, charged 3,900 USD', async () => {
    const e = await evaluateDeal(DEALS.brightwell);
    expect(e.billingSystem).toBe('Stripe');
    expect(e.plan.map((s) => s.type)).toEqual([
      'workspace',
      'create-subscription',
      'stripe-customer',
      'stripe-subscription',
      'salesforce-write-back',
    ]);
    expect(step(e, 'stripe-subscription')?.input).toMatchObject({ amount: 3900, quantity: 15 });
  });

  it('Nordlys: ends the card subscription so it does not renew on top of the invoice (R7)', async () => {
    const e = await evaluateDeal(DEALS.nordlys);
    expect(step(e, 'end-subscription')).toMatchObject({
      subscriptionId: 'SUB-501',
      stripeSubscriptionId: 'sub_1PxNordlys7Hq2Lw',
    });
    expect(step(e, 'kleer-invoice')?.netAmount).toBe(432000);
  });

  it('Halden add-on: updates SUB-502 to 95 seats and invoices 111 prorated days (R6)', async () => {
    const e = await evaluateDeal(DEALS.haldenAddOn);
    expect(step(e, 'update-subscription')).toMatchObject({ subscriptionId: 'SUB-502', seats: 95 });
    expect(step(e, 'create-subscription')).toBeUndefined();
    const invoice = step(e, 'kleer-invoice');
    expect(invoice?.input.lines[0]).toMatchObject({ quantity: 35, unitPrice: 94.27 });
    expect(invoice?.netAmount).toBe(3134.48);
    expect(invoice?.input.servicePeriod).toEqual({ start: '2026-11-10', end: '2027-02-28' });
    expect(step(e, 'kleer-customer')).toMatchObject({ action: 'use', customerNumber: '1042' });
  });

  it('Fjordline: invoice has the onboarding package as a second line; ARR leaves it out', async () => {
    const e = await evaluateDeal(DEALS.fjordline);
    expect(step(e, 'kleer-invoice')?.input.lines.map((l) => l.articleNumber)).toEqual([
      'ENT',
      'ONB',
    ]);
    expect(e.firstPayment).toEqual({ amount: 14980, currency: 'EUR' });
    expect(e.arr).toEqual({ amount: 13680, currency: 'EUR' });
  });

  it('Torvik: two-year deal invoiced one year at a time', async () => {
    const e = await evaluateDeal(DEALS.torvik);
    const invoice = step(e, 'kleer-invoice');
    expect(invoice?.netAmount).toBe(120000);
    expect(invoice?.input.servicePeriod).toEqual({ start: '2026-11-20', end: '2027-11-19' });
    expect(step(e, 'create-subscription')?.input.endDate).toBe('2028-11-19');
  });

  it('Okapi renewal: a new subscription, the old one ends on its own', async () => {
    const e = await evaluateDeal(DEALS.okapiRenewal);
    expect(step(e, 'create-subscription')?.input).toMatchObject({
      seats: 50,
      startDate: '2026-12-01',
    });
    expect(step(e, 'end-subscription')).toBeUndefined();
    expect(step(e, 'kleer-customer')).toMatchObject({ action: 'use', customerNumber: '1077' });
  });

  it('Wavecrest: the legacy card checkbox is a warning, not a block', async () => {
    const e = await evaluateDeal(DEALS.wavecrest);
    expect(e.checks.find((c) => c.id === 'R1-legacy')?.status).toBe('warn');
    expect(e.billingSystem).toBe('Kleer');
  });

  it('every ready invoice has 30-day terms and the opportunity as foreign ID', async () => {
    for (const id of [DEALS.nordlys, DEALS.fjordline, DEALS.torvik, DEALS.quill]) {
      const input = step(await evaluateDeal(id), 'kleer-invoice')?.input;
      expect(input).toMatchObject({ paymentTermsDays: 30, foreignId: id });
    }
  });
});

describe('deals already set up, and the fingerprint', () => {
  it('a deal with a subscription and invoice already is done, not set up again', async () => {
    const e = await evaluateDeal('006Wb0000000TIuAAB'); // Halden's original deal
    expect(e.verdict).toBe('done');
    expect(e.plan).toEqual([]);
  });

  it('the fingerprint changes with billing data, not with write-backs', async () => {
    const before = (await evaluateDeal(DEALS.brightwell)).fingerprint;
    await salesforce.updateOpportunity(DEALS.brightwell, { Subscription_ID__c: 'SUB-999' });
    const context = await loadContext(DEALS.brightwell);
    if (!context) throw new Error('missing');
    context.opportunity.Subscription_ID__c = null;
    expect(evaluate(context).fingerprint).toBe(before);
    await salesforce.updateOpportunity(DEALS.brightwell, { Number_of_Licenses__c: 16 });
    expect((await evaluateDeal(DEALS.brightwell)).fingerprint).not.toBe(before);
  });
});
