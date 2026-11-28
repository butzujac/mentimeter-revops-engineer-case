/**
 * Finance's billing rules (docs/context/billing-policy.md) as pure checks.
 *
 * `evaluate` takes everything the systems know about one deal and returns:
 * - the checks, each pass / fail / warn, with who can fix a failure
 * - a verdict: ready, po_missing (the one block finance may override),
 *   blocked (wrong or missing data in Salesforce), withdrawn or done
 * - the plan: exactly what approving the deal will create or change
 *
 * No connector calls here, so every rule is unit-tested against seed deals.
 * Decisions behind the rules: docs/notes/decisions.md.
 */
import type { CreateSubscriptionInput } from '@/lib/connectors/admin-app';
import type { CreateKleerCustomerInput, CreateKleerInvoiceInput } from '@/lib/connectors/kleer';
import type { OpportunityWithLines } from '@/lib/connectors/salesforce';
import type {
  KleerCustomer,
  KleerInvoice,
  OpportunityLineItem,
  PricebookEntry,
  Product,
  SalesforceAccount,
  SalesforceContact,
  SalesforceOpportunity,
  SalesforceUser,
  StripeCustomer,
  StripeSubscription,
  Subscription,
  Workspace,
} from '@/lib/systems/types';

export interface DealContext {
  opportunity: OpportunityWithLines;
  account: SalesforceAccount | null;
  owner: SalesforceUser | null;
  /** The account's Customer Success Manager, when one is named */
  csm: SalesforceUser | null;
  billingContact: SalesforceContact | null;
  /** The deal a renewal or add-on builds on */
  original: SalesforceOpportunity | null;
  workspaces: Workspace[];
  subscriptions: Subscription[];
  kleerCustomers: KleerCustomer[];
  /** Kleer invoices whose foreignId is this opportunity */
  kleerInvoices: KleerInvoice[];
  stripeCustomers: StripeCustomer[];
  stripeSubscriptions: StripeSubscription[];
  pricebook: PricebookEntry[];
  products: Product[];
  today: string;
  /**
   * Finance already acted on this deal in the app, so the IDs on it are the
   * app's own work, not a sign that someone set it up by hand.
   */
  handledByApp?: boolean;
}

export type Verdict = 'ready' | 'po_missing' | 'blocked' | 'withdrawn' | 'done';
export type CheckStatus = 'pass' | 'fail' | 'warn';
/** Only a missing PO may be overridden by finance (decision D5). */
export type CheckKind = 'hard' | 'po';
export type FixBy = 'deal_owner' | 'deal_desk';

export interface Check {
  id: string;
  rule: string;
  label: string;
  status: CheckStatus;
  kind: CheckKind;
  message: string;
  fixBy: FixBy | null;
  /** Where in Salesforce a failing check is fixed: Salesforce is the source of truth */
  where: string | null;
}

/** The Salesforce field each failing check is fixed in. */
const FIX_IN: Record<string, string> = {
  account: 'Opportunity › Account',
  R1: 'Opportunity › Payment_Method__c',
  R2: 'Opportunity › Payment_Method__c (set it to Invoice)',
  'R8-line': 'Opportunity › Products (line items)',
  'R8-licences': 'Opportunity › Number_of_Licenses__c, or the line item quantity',
  'R8-price': 'Opportunity › Price_per_License_per_Year__c, or the line item price',
  'R8-discount': 'Opportunity › Discount__c, or the line item discount',
  'R8-total': 'Opportunity › Products (line items)',
  'R8-currency': 'Opportunity › CurrencyIsoCode, or Account › CurrencyIsoCode',
  P5: 'Opportunity › Number_of_Licenses__c',
  P3: 'Opportunity › Discount_Approval__c (Deal Desk approves)',
  dates: 'Opportunity › Start_Date__c and End_Date__c',
  'R4-name': 'Account › Legal_Entity_Name__c',
  'R4-email': 'Account › Invoice_Email__c',
  'R4-vat': 'Account › VAT_Number__c',
  X2: 'Account › Workspace_ID__c',
  R6: 'Opportunity › Total_Licenses__c, End_Date__c or Original_Opportunity__c',
  X3: 'Not in Salesforce: the customer updates their card',
  'X3-currency': 'Opportunity › CurrencyIsoCode',
  R3: 'Opportunity › PO_Number__c',
};

export interface Money {
  amount: number;
  currency: string;
}

export type BillingSystem = 'Kleer' | 'Stripe';

export type PlanStep = { key: string; summary: string } & (
  | {
      type: 'workspace';
      action: 'use' | 'link' | 'create';
      workspaceId: string | null;
      name: string;
      domain: string | null;
      region: 'EU' | 'US';
    }
  | { type: 'create-subscription'; input: Omit<CreateSubscriptionInput, 'workspaceId'> }
  | { type: 'update-subscription'; subscriptionId: string; seats: number }
  | {
      type: 'end-subscription';
      subscriptionId: string;
      stripeSubscriptionId: string | null;
    }
  | {
      type: 'kleer-customer';
      action: 'use' | 'create';
      customerNumber: string | null;
      input: CreateKleerCustomerInput | null;
    }
  | {
      type: 'kleer-invoice';
      input: Omit<CreateKleerInvoiceInput, 'customerNumber'>;
      netAmount: number;
      /** Held until the PO arrives (R3) */
      held: boolean;
    }
  | {
      type: 'stripe-customer';
      action: 'use' | 'create';
      customerId: string | null;
      input: { name: string; email: string; currency: string } | null;
    }
  | {
      type: 'stripe-subscription';
      input: {
        plan: string;
        quantity: number;
        currency: string;
        amount: number;
        start_date: string;
      };
    }
  | { type: 'salesforce-write-back' }
);

export interface Evaluation {
  verdict: Verdict;
  /** One line for the deal list and the transition log */
  headline: string;
  checks: Check[];
  plan: PlanStep[];
  billingSystem: BillingSystem | null;
  /** What the first invoice or card charge comes to, net of VAT */
  firstPayment: Money | null;
  /** Yearly subscription value added by this deal (no one-offs) */
  arr: Money | null;
  ownerName: string | null;
  ownerEmail: string | null;
  csmName: string | null;
  csmEmail: string | null;
  billingContactName: string | null;
  /** New business, add-on or renewal */
  dealType: string;
  /** Contract start: the deadline for billing and onboarding */
  startDate: string | null;
  /** Changes when any billing-relevant field changes (decision D10) */
  fingerprint: string;
}

// ── Reference data ─────────────────────────────────────────────

const EU_COUNTRIES: Record<string, string> = {
  Austria: 'AT',
  Belgium: 'BE',
  Bulgaria: 'BG',
  Croatia: 'HR',
  Cyprus: 'CY',
  Czechia: 'CZ',
  Denmark: 'DK',
  Estonia: 'EE',
  Finland: 'FI',
  France: 'FR',
  Germany: 'DE',
  Greece: 'EL',
  Hungary: 'HU',
  Ireland: 'IE',
  Italy: 'IT',
  Latvia: 'LV',
  Lithuania: 'LT',
  Luxembourg: 'LU',
  Malta: 'MT',
  Netherlands: 'NL',
  Poland: 'PL',
  Portugal: 'PT',
  Romania: 'RO',
  Slovakia: 'SK',
  Slovenia: 'SI',
  Spain: 'ES',
  Sweden: 'SE',
};

/** VAT ID formats (no VIES lookup, decision D23). Others: country code + 2–13 characters. */
const VAT_FORMATS: Record<string, RegExp> = {
  AT: /^ATU\d{8}$/,
  BE: /^BE[01]\d{9}$/,
  DE: /^DE\d{9}$/,
  DK: /^DK\d{8}$/,
  ES: /^ES[A-Z0-9]\d{7}[A-Z0-9]$/,
  FI: /^FI\d{8}$/,
  FR: /^FR[A-HJ-NP-Z0-9]{2}\d{9}$/,
  IE: /^IE(\d{7}[A-W][A-I]?|\d[A-Z+*]\d{5}[A-W])$/,
  IT: /^IT\d{11}$/,
  LU: /^LU\d{8}$/,
  NL: /^NL\d{9}B\d{2}$/,
  PL: /^PL\d{10}$/,
  PT: /^PT\d{9}$/,
  SE: /^SE\d{12}$/,
};

const CARD_LIMIT_EUR = 10_000;
const PAYMENT_TERMS_DAYS = 30;
const DISCOUNT_APPROVAL_ABOVE = 25;
/**
 * Left out of the fingerprint: the app's own write-backs, and the PO. Finance
 * approves a missing-PO deal knowing the PO comes later, so its arrival must
 * not count as "the deal changed after approval".
 */
const WRITE_BACK_EXCLUDED = new Set([
  'LastModifiedDate',
  'Description',
  'Subscription_ID__c',
  'Invoice_Number__c',
  'PO_Number__c',
]);

// ── Small helpers ──────────────────────────────────────────────

export const round2 = (n: number) => Math.round(n * 100) / 100;

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The last day of a year that starts on `start`. */
export function oneYearEnd(start: string): string {
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return addDays(d.toISOString().slice(0, 10), -1);
}

/** Days from start to end, both included. */
export function daysInclusive(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
}

function longDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

const money = (amount: number, currency: string) =>
  `${amount.toLocaleString('en-GB', { maximumFractionDigits: 2 })} ${currency}`;

const isEmail = (value: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** FNV-1a over a stable JSON string. Enough to notice that something changed. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Everything a billing decision depends on. Write-back fields don't count. */
export function fingerprint(ctx: Pick<DealContext, 'opportunity' | 'account'>): string {
  const o = ctx.opportunity;
  const fields = Object.keys(o)
    .filter((k) => !WRITE_BACK_EXCLUDED.has(k) && k !== 'OpportunityLineItems')
    .sort()
    .map((k) => [k, o[k]]);
  const lines = o.OpportunityLineItems.records
    .map((l) => [l.ProductCode, l.Quantity, l.UnitPrice, l.Discount, l.TotalPrice, l.ServiceDate])
    .sort();
  const a = ctx.account;
  const account = a && [
    a.Legal_Entity_Name__c,
    a.VAT_Number__c,
    a.Invoice_Email__c,
    a.PO_Required__c,
    a.CurrencyIsoCode,
    a.BillingCountry,
  ];
  return hash(JSON.stringify([fields, lines, account]));
}

// ── Lookups across systems ─────────────────────────────────────

type WorkspaceMatch =
  | { kind: 'use' | 'link'; workspace: Workspace }
  | { kind: 'create' }
  | { kind: 'ambiguous'; candidates: Workspace[] }
  | { kind: 'missing'; workspaceId: string };

/** The account's workspace: the one Salesforce names, a linked one, or one match by domain. */
export function resolveWorkspace(ctx: DealContext): WorkspaceMatch {
  const account = ctx.account;
  if (!account) return { kind: 'create' };
  if (account.Workspace_ID__c) {
    const named = ctx.workspaces.find((w) => w.id === account.Workspace_ID__c);
    if (!named) return { kind: 'missing', workspaceId: account.Workspace_ID__c };
    return { kind: named.salesforceAccountId === account.Id ? 'use' : 'link', workspace: named };
  }
  const linked = ctx.workspaces.filter((w) => w.salesforceAccountId === account.Id);
  if (linked.length === 1) return { kind: 'use', workspace: linked[0] };
  if (linked.length > 1) return { kind: 'ambiguous', candidates: linked };
  const domain = hostOf(account.Website);
  const byDomain = ctx.workspaces.filter((w) => !w.salesforceAccountId && w.domain === domain);
  if (byDomain.length === 1) return { kind: 'link', workspace: byDomain[0] };
  if (byDomain.length > 1) return { kind: 'ambiguous', candidates: byDomain };
  return { kind: 'create' };
}

function kleerCustomerFor(ctx: DealContext): KleerCustomer | null {
  const account = ctx.account;
  if (!account) return null;
  if (account.Kleer_Customer_Number__c) {
    const linked = ctx.kleerCustomers.find(
      (c) => c.customerNumber === account.Kleer_Customer_Number__c,
    );
    if (linked) return linked;
  }
  // Never by name: Kleer has "Grunwald Bank AG" for Salesforce's "Grünwald Bank AG".
  const vat = account.VAT_Number__c?.replace(/\s/g, '');
  return (vat && ctx.kleerCustomers.find((c) => c.vatNumber?.replace(/\s/g, '') === vat)) || null;
}

function cardExpired(customer: StripeCustomer, today: string): boolean {
  const card = customer.default_payment_method;
  if (!card) return true;
  const firstOfNextMonth = new Date(Date.UTC(card.exp_year, card.exp_month, 1));
  return firstOfNextMonth.toISOString().slice(0, 10) <= today;
}

/** Currency units per EUR, from the Enterprise list prices. No FX table is given (D21). */
function unitsPerEur(pricebook: PricebookEntry[], currency: string): number | null {
  const eur = pricebook.find((p) => p.ProductCode === 'ENT' && p.CurrencyIsoCode === 'EUR');
  const other = pricebook.find((p) => p.ProductCode === 'ENT' && p.CurrencyIsoCode === currency);
  return eur && other ? other.UnitPrice / eur.UnitPrice : null;
}

// ── The evaluation ─────────────────────────────────────────────

interface Charge {
  lines: CreateKleerInvoiceInput['lines'];
  period: { start: string; end: string };
  net: number;
}

/** The first invoice or card charge: one year (or the co-termed rest), plus one-offs. */
function firstCharge(
  ctx: DealContext,
  planLine: OpportunityLineItem,
  product: Product,
  start: string,
  end: string,
): Charge {
  const o = ctx.opportunity;
  const isAddOn = o.RecordType.DeveloperName === 'Add_on';
  const upfront = o.Multi_Year_deal__c && o.Multi_Year_Payment_Terms__c === 'Paid upfront';
  const periodEnd = isAddOn || upfront ? end : [end, oneYearEnd(start)].sort()[0];
  const lines: Charge['lines'] = [];
  if (isAddOn) {
    // R6: added licences co-termed and prorated by day (D22: inclusive days / 365).
    const days = daysInclusive(start, periodEnd);
    lines.push({
      articleNumber: product.ProductCode,
      description: `${product.Name} licenses added, ${longDate(start)} to ${longDate(periodEnd)} (${days} days, prorated)`,
      quantity: planLine.Quantity,
      unitPrice: round2((planLine.UnitPrice * days) / 365),
      discountPercent: planLine.Discount,
    });
  } else {
    const years = upfront ? Math.max(1, Math.round(daysInclusive(start, end) / 365)) : 1;
    lines.push({
      articleNumber: product.ProductCode,
      description: `${product.Name} licenses, ${longDate(start)} to ${longDate(periodEnd)}`,
      quantity: planLine.Quantity,
      unitPrice: planLine.UnitPrice * years,
      discountPercent: planLine.Discount,
    });
  }
  for (const line of o.OpportunityLineItems.records) {
    const p = ctx.products.find((x) => x.ProductCode === line.ProductCode);
    if (line === planLine || p?.Family !== 'Services') continue;
    lines.push({
      articleNumber: line.ProductCode,
      description: p.Name,
      quantity: line.Quantity,
      unitPrice: line.UnitPrice,
      discountPercent: line.Discount,
    });
  }
  const net = round2(
    lines.reduce(
      (sum, l) => sum + round2(l.quantity * l.unitPrice * (1 - (l.discountPercent ?? 0) / 100)),
      0,
    ),
  );
  return { lines, period: { start, end: periodEnd }, net };
}

function headlineOf(verdict: Verdict, checks: Check[], fallback: string): string {
  const failing = checks.filter((c) => c.status === 'fail').map((c) => c.label);
  if (verdict === 'blocked') return `Blocked: ${failing.join('; ')}`;
  if (verdict === 'po_missing') return 'Missing PO: invoice prepared and held';
  return fallback;
}

export function evaluate(ctx: DealContext): Evaluation {
  const o = ctx.opportunity;
  const a = ctx.account;
  const checks: Check[] = [];
  const base = {
    checks,
    plan: [] as PlanStep[],
    billingSystem: null as BillingSystem | null,
    firstPayment: null as Money | null,
    arr: null as Money | null,
    ownerName: ctx.owner?.Name ?? null,
    ownerEmail: ctx.owner?.Email ?? null,
    csmName: ctx.csm?.Name ?? null,
    csmEmail: ctx.csm?.Email ?? null,
    billingContactName: ctx.billingContact?.Name ?? null,
    dealType: o.RecordType.DeveloperName,
    startDate: o.Start_Date__c,
    fingerprint: fingerprint(ctx),
  };
  const add = (
    id: string,
    rule: string,
    label: string,
    status: CheckStatus,
    message: string,
    fixBy: FixBy | null = status === 'fail' ? 'deal_owner' : null,
    kind: CheckKind = 'hard',
  ) =>
    checks.push({
      id,
      rule,
      label,
      status,
      kind,
      message,
      fixBy,
      where: status === 'fail' ? (FIX_IN[id] ?? null) : null,
    });

  // Withdrawn or already set up: nothing to check.
  if (o.StageName !== 'Closed Won') {
    return {
      ...base,
      verdict: 'withdrawn',
      headline: `Not Closed Won any more: Salesforce says ${o.StageName}`,
    };
  }
  const invoice = ctx.kleerInvoices.find((i) => i.type === 'invoice' && i.status !== 'credited');
  const charge = ctx.stripeSubscriptions.find(
    (s) => s.metadata.salesforce_opportunity_id === o.Id && s.status !== 'canceled',
  );
  if (!ctx.handledByApp && (o.Subscription_ID__c || o.Invoice_Number__c || invoice || charge)) {
    const refs = [
      o.Subscription_ID__c && `subscription ${o.Subscription_ID__c}`,
      (o.Invoice_Number__c ?? invoice?.invoiceNumber) &&
        `invoice ${o.Invoice_Number__c ?? invoice?.invoiceNumber}`,
      charge && `Stripe ${charge.id}`,
    ].filter(Boolean);
    return { ...base, verdict: 'done', headline: `Already set up: ${refs.join(', ')}` };
  }
  if (!a) {
    add('account', '–', 'Account exists', 'fail', `Account ${o.AccountId} not found in Salesforce`);
    return { ...base, verdict: 'blocked', headline: headlineOf('blocked', checks, '') };
  }

  // R1: payment method decides the billing system.
  const method = o.Payment_Method__c;
  const billingSystem: BillingSystem | null =
    method === 'Invoice' ? 'Kleer' : method === 'Card' ? 'Stripe' : null;
  if (billingSystem) {
    add('R1', 'R1', 'Payment method', 'pass', `${method}: billed in ${billingSystem}`);
  } else {
    add('R1', 'R1', 'Payment method', 'fail', `Payment method is ${method ?? 'empty'}`);
  }
  if (method === 'Invoice' && o.Credit_Card_Payment__c) {
    add(
      'R1-legacy',
      'R1',
      'Legacy card checkbox',
      'warn',
      'The legacy "Credit card payment" box is ticked, but the payment method is Invoice. Billing by invoice.',
    );
  }

  // R8: the numbers agree with each other, the price book and the account.
  const lines = o.OpportunityLineItems.records;
  const product = ctx.products.find((p) => p.ProductCode === o.Plan__c) ?? null;
  const planLine = lines.find((l) => l.ProductCode === o.Plan__c) ?? null;
  const list = ctx.pricebook.find(
    (p) => p.ProductCode === o.Plan__c && p.CurrencyIsoCode === o.CurrencyIsoCode,
  );
  if (!product || !planLine) {
    add(
      'R8-line',
      'R8',
      'Plan line item',
      'fail',
      `No line item for plan ${o.Plan__c ?? '(none)'}`,
    );
  } else {
    const n = o.Number_of_Licenses__c;
    if (n !== planLine.Quantity) {
      add(
        'R8-licences',
        'R8',
        'Licence count',
        'fail',
        `Number of licences says ${n ?? 'nothing'}, the ${planLine.ProductCode} line item says ${planLine.Quantity}. Fix whichever is wrong.`,
      );
    }
    if (!list) {
      add(
        'R8-price',
        'R8',
        'List price',
        'fail',
        `The price book has no ${o.Plan__c} price in ${o.CurrencyIsoCode}`,
      );
    } else if (
      planLine.UnitPrice !== list.UnitPrice ||
      o.Price_per_License_per_Year__c !== list.UnitPrice
    ) {
      add(
        'R8-price',
        'R8',
        'List price',
        'fail',
        `List price is ${money(list.UnitPrice, o.CurrencyIsoCode)}, the deal says ${o.Price_per_License_per_Year__c} and the line item ${planLine.UnitPrice}`,
      );
    }
    if (planLine.Discount !== (o.Discount__c ?? 0)) {
      add(
        'R8-discount',
        'R8',
        'Discount',
        'fail',
        `The deal says ${o.Discount__c ?? 0}% off, the line item ${planLine.Discount}%`,
      );
    }
    const expected = round2(planLine.Quantity * planLine.UnitPrice * (1 - planLine.Discount / 100));
    if (Math.abs(expected - planLine.TotalPrice) > 0.01) {
      add(
        'R8-total',
        'R8',
        'Line total',
        'fail',
        `Licences × list price × (1 − discount) = ${money(expected, o.CurrencyIsoCode)}, the line says ${money(planLine.TotalPrice, o.CurrencyIsoCode)}`,
      );
    }
    if (!checks.some((c) => c.id.startsWith('R8-'))) {
      add(
        'R8',
        'R8',
        'Amount',
        'pass',
        `${planLine.Quantity} × ${money(planLine.UnitPrice, o.CurrencyIsoCode)} × (1 − ${planLine.Discount}%) = ${money(planLine.TotalPrice, o.CurrencyIsoCode)} a year`,
      );
    }
  }
  if (a.CurrencyIsoCode !== o.CurrencyIsoCode) {
    add(
      'R8-currency',
      'R8',
      'Currency',
      'fail',
      `The deal is in ${o.CurrencyIsoCode}, the account in ${a.CurrencyIsoCode}. R8 bills in the account's currency: align them in Salesforce.`,
    );
  }

  // Product minimum and discount approval.
  const totalLicences = o.Total_Licenses__c ?? o.Number_of_Licenses__c ?? 0;
  if (product?.Min_Licenses__c && totalLicences < product.Min_Licenses__c) {
    add(
      'P5',
      'Products',
      'Minimum licences',
      'fail',
      `${product.Name} needs at least ${product.Min_Licenses__c} licences, the customer will have ${totalLicences}`,
    );
  }
  if ((o.Discount__c ?? 0) > DISCOUNT_APPROVAL_ABOVE && o.Discount_Approval__c !== 'Approved') {
    add(
      'P3',
      'Discounts',
      'Discount approval',
      'fail',
      `${o.Discount__c}% off needs Deal Desk approval, it is ${o.Discount_Approval__c ?? 'not requested'}`,
      'deal_desk',
    );
  }

  // Contract dates.
  const start = o.Start_Date__c;
  const end = o.End_Date__c;
  if (!start || !end || end < start) {
    add(
      'dates',
      'Contract',
      'Contract dates',
      'fail',
      !start || !end ? 'Start or end date missing' : 'The end date is before the start date',
    );
  }

  // R4: who and where to invoice.
  if (!a.Legal_Entity_Name__c?.trim()) {
    add('R4-name', 'R4', 'Legal entity name', 'fail', 'The account has no legal entity name');
  }
  const email = a.Invoice_Email__c?.trim() ?? '';
  if (!email) {
    add('R4-email', 'R4', 'Billing email', 'fail', 'The account has no invoice email');
  } else if (!isEmail(email)) {
    add('R4-email', 'R4', 'Billing email', 'fail', `"${email}" is not a valid email address`);
  } else {
    add('R4-email', 'R4', 'Billing email', 'pass', `${a.Legal_Entity_Name__c}, ${email}`);
  }
  if (billingSystem === 'Kleer') {
    const code = EU_COUNTRIES[a.BillingCountry];
    const vat = a.VAT_Number__c?.replace(/[\s.-]/g, '').toUpperCase() ?? '';
    if (!code) {
      add('R4-vat', 'R4', 'VAT', 'pass', `${a.BillingCountry} is outside the EU: no VAT ID needed`);
    } else if (code === 'SE') {
      add('R4-vat', 'R4', 'VAT', 'pass', 'Swedish customer: 25% Swedish VAT');
    } else if (!vat) {
      add(
        'R4-vat',
        'R4',
        'VAT number',
        'fail',
        `${a.BillingCountry} is in the EU: a VAT number is required. Without one Kleer charges 25% Swedish VAT.`,
      );
    } else if (
      !(VAT_FORMATS[code] ?? /^[A-Z]{2}[A-Z0-9]{2,13}$/).test(vat) ||
      !vat.startsWith(code)
    ) {
      add(
        'R4-vat',
        'R4',
        'VAT number',
        'fail',
        `"${a.VAT_Number__c}" is not a valid ${a.BillingCountry} VAT number`,
      );
    } else {
      add('R4-vat', 'R4', 'VAT', 'pass', `${a.VAT_Number__c}: reverse charge, 0% VAT`);
    }
  }

  // Workspace (X2): the account's own, one self-service match, or a new one.
  const ws = resolveWorkspace(ctx);
  if (ws.kind === 'ambiguous') {
    add(
      'X2',
      'Workspace',
      'Workspace',
      'fail',
      `${ws.candidates.length} workspaces match: ${ws.candidates.map((w) => `${w.id} ${w.name} (${w.activeMembers} members)`).join(', ')}. Set Workspace ID on the account in Salesforce to the one to upgrade.`,
    );
  } else if (ws.kind === 'missing') {
    add(
      'X2',
      'Workspace',
      'Workspace',
      'fail',
      `The account's Workspace ID ${ws.workspaceId} does not exist in the admin app`,
    );
  }
  const workspace = ws.kind === 'use' || ws.kind === 'link' ? ws.workspace : null;

  // R6: an add-on updates the subscription it adds to.
  const kind = o.RecordType.DeveloperName;
  const originalSubId = ctx.original?.Subscription_ID__c ?? null;
  const target =
    kind === 'Add_on'
      ? (ctx.subscriptions.find((s) => s.id === originalSubId) ??
        ctx.subscriptions.find(
          (s) => s.workspaceId === workspace?.id && s.plan === o.Plan__c && s.status === 'Active',
        ) ??
        null)
      : null;
  if (kind === 'Add_on') {
    if (!target) {
      add('R6', 'R6', 'Subscription to add to', 'fail', 'No active subscription found to add to');
    } else {
      const added = o.Number_of_Licenses__c ?? 0;
      if (target.seats + added !== o.Total_Licenses__c) {
        add(
          'R6',
          'R6',
          'Licence total',
          'fail',
          `${target.id} has ${target.seats} seats + ${added} added = ${target.seats + added}, the deal says ${o.Total_Licenses__c} in total`,
        );
      } else if (end !== target.endDate) {
        add(
          'R6',
          'R6',
          'Co-term',
          'fail',
          `Add-on ends ${end}, ${target.id} ends ${target.endDate}. Added licences co-term with the existing subscription.`,
        );
      } else {
        add(
          'R6',
          'R6',
          'Add-on',
          'pass',
          `${target.id}: ${target.seats} → ${o.Total_Licenses__c} seats, co-termed to ${target.endDate}`,
        );
      }
    }
  }

  // R7: subscriptions the deal replaces must stop, or the customer pays twice.
  const replaced =
    workspace && start
      ? ctx.subscriptions.filter(
          (s) =>
            s.workspaceId === workspace.id &&
            s.id !== target?.id &&
            s.id !== o.Subscription_ID__c &&
            (s.status === 'Active' || s.status === 'Scheduled') &&
            (s.autoRenew || s.endDate >= start),
        )
      : [];
  const stripeOf = (s: Subscription) =>
    s.billingSystem === 'Stripe'
      ? (ctx.stripeSubscriptions.find((x) => x.id === s.billingReference) ?? null)
      : null;
  for (const old of replaced) {
    const card = stripeOf(old);
    add(
      `R7-${old.id}`,
      'R7',
      'Old subscription ends',
      'pass',
      `${old.id} (${old.plan} × ${old.seats}, ${old.billingSystem}${old.autoRenew ? ', renews automatically' : ''}) will be ended${card ? ` and ${card.id} set not to renew` : ''}`,
    );
  }

  // Card deals: the card must work, and R2 caps the amount.
  const stripeCustomer =
    billingSystem === 'Stripe' && workspace
      ? (ctx.stripeCustomers.find((c) => c.metadata.workspace_id === workspace.id) ?? null)
      : null;
  if (stripeCustomer && cardExpired(stripeCustomer, ctx.today)) {
    const card = stripeCustomer.default_payment_method;
    add(
      'X3',
      'Card',
      'Card on file',
      'fail',
      `The card on file${card ? ` (${card.brand} •••• ${card.last4}, ${String(card.exp_month).padStart(2, '0')}/${card.exp_year})` : ''} has expired: the charge would fail. The customer must update it.`,
    );
  }
  if (stripeCustomer?.currency && stripeCustomer.currency !== o.CurrencyIsoCode.toLowerCase()) {
    add(
      'X3-currency',
      'Card',
      'Stripe currency',
      'fail',
      `The Stripe customer pays in ${stripeCustomer.currency.toUpperCase()}, the deal is in ${o.CurrencyIsoCode}`,
    );
  }

  const chargeInfo =
    product && planLine && start && end ? firstCharge(ctx, planLine, product, start, end) : null;
  if (billingSystem === 'Stripe' && chargeInfo) {
    const rate = unitsPerEur(ctx.pricebook, o.CurrencyIsoCode);
    if (!rate) {
      add('R2', 'R2', 'Card limit', 'fail', `No exchange rate for ${o.CurrencyIsoCode}`);
    } else {
      const eur = round2(chargeInfo.net / rate);
      const shown = `${money(chargeInfo.net, o.CurrencyIsoCode)}${o.CurrencyIsoCode === 'EUR' ? '' : ` (≈ ${money(eur, 'EUR')})`}`;
      if (eur > CARD_LIMIT_EUR) {
        add(
          'R2',
          'R2',
          'Card limit',
          'fail',
          `First year is ${shown}. Card is only allowed up to ${money(CARD_LIMIT_EUR, 'EUR')}: change the payment method to Invoice.`,
        );
      } else {
        add('R2', 'R2', 'Card limit', 'pass', `First year is ${shown}, within the card limit`);
      }
    }
  }

  // R3: the one check finance may override.
  if (billingSystem === 'Kleer' && a.PO_Required__c) {
    if (o.PO_Number__c?.trim()) {
      add('R3', 'R3', 'PO number', 'pass', `PO ${o.PO_Number__c} (required by the account)`);
    } else {
      add(
        'R3',
        'R3',
        'PO number',
        'fail',
        'The account requires a PO. The invoice is prepared but nothing goes to Kleer until the PO is on the deal.',
        'deal_owner',
        'po',
      );
    }
  }

  const failing = checks.filter((c) => c.status === 'fail');
  const verdict: Verdict = failing.some((c) => c.kind === 'hard')
    ? 'blocked'
    : failing.length > 0
      ? 'po_missing'
      : 'ready';
  const firstPayment = chargeInfo ? { amount: chargeInfo.net, currency: o.CurrencyIsoCode } : null;
  const arr = planLine ? { amount: planLine.TotalPrice, currency: o.CurrencyIsoCode } : null;

  if (verdict === 'blocked' || !product || !planLine || !start || !end || !chargeInfo) {
    return {
      ...base,
      verdict,
      headline: headlineOf(verdict, checks, ''),
      billingSystem,
      firstPayment,
      arr,
    };
  }

  // ── The plan: what approving creates or changes ──
  const plan: PlanStep[] = [];
  const region: 'EU' | 'US' = ['United States', 'Canada'].includes(a.BillingCountry) ? 'US' : 'EU';
  const domain = hostOf(a.Website);
  if (workspace) {
    plan.push({
      key: 'workspace',
      type: 'workspace',
      action: ws.kind === 'link' ? 'link' : 'use',
      workspaceId: workspace.id,
      name: workspace.name,
      domain: workspace.domain,
      region: workspace.region,
      summary:
        ws.kind === 'link'
          ? `Link self-service workspace ${workspace.id} "${workspace.name}" (${workspace.activeMembers} members) to the account`
          : `Use workspace ${workspace.id} "${workspace.name}"`,
    });
  } else {
    plan.push({
      key: 'workspace',
      type: 'workspace',
      action: 'create',
      workspaceId: null,
      name: a.Name,
      domain,
      region,
      summary: `Create workspace "${a.Name}" (${region}${domain ? `, ${domain}` : ''})`,
    });
  }
  const billingRef = billingSystem as BillingSystem;
  if (target) {
    plan.push({
      key: 'subscription',
      type: 'update-subscription',
      subscriptionId: target.id,
      seats: totalLicences,
      summary: `Update ${target.id}: ${target.seats} → ${totalLicences} seats, ends ${target.endDate} as before`,
    });
  } else {
    const status = start > ctx.today ? 'Scheduled' : 'Active';
    plan.push({
      key: 'subscription',
      type: 'create-subscription',
      input: {
        salesforceAccountId: a.Id,
        plan: product.ProductCode,
        seats: totalLicences,
        startDate: start,
        endDate: end,
        billingSystem: billingRef,
        status,
        autoRenew: false,
      },
      summary: `Create ${product.Name} subscription, ${totalLicences} seats, ${longDate(start)} to ${longDate(end)} (${status}), billed in ${billingRef}`,
    });
  }
  for (const old of replaced) {
    const card = stripeOf(old);
    plan.push({
      key: `end:${old.id}`,
      type: 'end-subscription',
      subscriptionId: old.id,
      stripeSubscriptionId: card?.id ?? null,
      summary: `End ${old.id} (${old.plan} × ${old.seats}) and turn off auto-renew${card ? `; Stripe ${card.id}: cancel at period end (${card.current_period_end})` : ''}`,
    });
  }
  const held = verdict === 'po_missing';
  if (billingRef === 'Kleer') {
    const customer = kleerCustomerFor(ctx);
    const address = [
      a.BillingStreet,
      [a.BillingPostalCode, a.BillingCity].filter(Boolean).join(' '),
    ]
      .filter(Boolean)
      .join(', ');
    plan.push(
      customer
        ? {
            key: 'kleer-customer',
            type: 'kleer-customer',
            action: 'use',
            customerNumber: customer.customerNumber,
            input: null,
            summary: `Use Kleer customer ${customer.customerNumber} "${customer.name}"`,
          }
        : {
            key: 'kleer-customer',
            type: 'kleer-customer',
            action: 'create',
            customerNumber: null,
            input: {
              name: a.Legal_Entity_Name__c as string,
              email,
              country: a.BillingCountry,
              currency: o.CurrencyIsoCode,
              vatNumber: a.VAT_Number__c,
              address: address || null,
            },
            summary: `Create Kleer customer "${a.Legal_Entity_Name__c}" (${a.BillingCountry}, ${o.CurrencyIsoCode}${a.VAT_Number__c ? `, VAT ${a.VAT_Number__c}` : ''})`,
          },
    );
    plan.push({
      key: 'kleer-invoice',
      type: 'kleer-invoice',
      input: {
        currency: o.CurrencyIsoCode,
        lines: chargeInfo.lines,
        servicePeriod: chargeInfo.period,
        paymentTermsDays: PAYMENT_TERMS_DAYS,
        poNumber: o.PO_Number__c?.trim() || null,
        yourReference: ctx.billingContact?.Name ?? null,
        foreignId: o.Id,
      },
      netAmount: chargeInfo.net,
      held,
      summary: `${held ? 'Prepare (held for PO)' : 'Create and send'} invoice: ${money(chargeInfo.net, o.CurrencyIsoCode)} net, ${longDate(chargeInfo.period.start)} to ${longDate(chargeInfo.period.end)}, 30 days${o.PO_Number__c ? `, PO ${o.PO_Number__c}` : ''}`,
    });
  } else {
    plan.push(
      stripeCustomer
        ? {
            key: 'stripe-customer',
            type: 'stripe-customer',
            action: 'use',
            customerId: stripeCustomer.id,
            input: null,
            summary: `Use Stripe customer ${stripeCustomer.id}`,
          }
        : {
            key: 'stripe-customer',
            type: 'stripe-customer',
            action: 'create',
            customerId: null,
            input: {
              name: a.Legal_Entity_Name__c as string,
              email,
              currency: o.CurrencyIsoCode.toLowerCase(),
            },
            summary: `Create Stripe customer "${a.Legal_Entity_Name__c}" (${email})`,
          },
    );
    plan.push({
      key: 'stripe-subscription',
      type: 'stripe-subscription',
      input: {
        plan: product.ProductCode,
        quantity: planLine.Quantity,
        currency: o.CurrencyIsoCode.toLowerCase(),
        amount: chargeInfo.net,
        start_date: start,
      },
      summary: `Charge the card ${money(chargeInfo.net, o.CurrencyIsoCode)} for ${planLine.Quantity} × ${product.Name}, from ${longDate(start)}`,
    });
  }
  plan.push({
    key: 'write-back',
    type: 'salesforce-write-back',
    summary: 'Write the subscription ID and invoice number back to the deal in Salesforce',
  });

  const what =
    billingRef === 'Kleer'
      ? `invoice ${money(chargeInfo.net, o.CurrencyIsoCode)}`
      : `card charge ${money(chargeInfo.net, o.CurrencyIsoCode)}`;
  return {
    ...base,
    verdict,
    headline: verdict === 'ready' ? `Ready: ${what}` : headlineOf(verdict, checks, ''),
    plan,
    billingSystem,
    firstPayment,
    arr,
  };
}
