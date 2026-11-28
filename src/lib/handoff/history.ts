/**
 * Won deals that were set up before this app (decision D16): report their
 * billing status and check the invoice against the deal. Read only.
 */
import { today } from '@/lib/clock';
import { adminApp, kleer, salesforce, stripe } from '@/lib/connectors';
import type { KleerInvoice, SalesforceOpportunity } from '@/lib/systems/types';

export type PaymentStatus = 'paid' | 'sent' | 'overdue' | 'draft' | 'past_due' | 'unknown';

export interface HistoryDeal {
  opportunity: SalesforceOpportunity;
  subscriptionId: string | null;
  invoice: KleerInvoice | null;
  /** Credit notes and the invoices they replaced, for context */
  credited: KleerInvoice[];
  payment: PaymentStatus;
  /** Where the invoice and the deal disagree */
  problems: string[];
}

export async function loadHistory(exclude: Set<string>): Promise<HistoryDeal[]> {
  const [won, invoices, subscriptions, stripeSubs] = await Promise.all([
    salesforce.listOpportunities({ stage: 'Closed Won' }),
    kleer.findInvoices(),
    adminApp.listSubscriptions(),
    stripe.listSubscriptions(),
  ]);
  const day = today();
  return won
    .filter((o) => !exclude.has(o.Id) && (o.Subscription_ID__c || o.Invoice_Number__c))
    .map((o) => {
      const invoice = invoices.find((i) => i.invoiceNumber === o.Invoice_Number__c) ?? null;
      const subscription = subscriptions.find((s) => s.id === o.Subscription_ID__c);
      const card =
        subscription?.billingSystem === 'Stripe'
          ? stripeSubs.find((s) => s.id === subscription.billingReference)
          : undefined;
      const credited = invoice
        ? invoices.filter(
            (i) =>
              i.customerNumber === invoice.customerNumber &&
              i.invoiceNumber !== invoice.invoiceNumber &&
              (i.type === 'credit_note' || i.status === 'credited') &&
              i.servicePeriod.start === invoice.servicePeriod.start,
          )
        : [];
      let payment: PaymentStatus = 'unknown';
      if (card) payment = card.latest_invoice_status === 'paid' ? 'paid' : 'past_due';
      else if (invoice?.status === 'paid') payment = 'paid';
      else if (invoice?.status === 'sent') payment = invoice.dueDate < day ? 'overdue' : 'sent';
      else if (invoice?.status === 'draft') payment = 'draft';

      const problems: string[] = [];
      if (o.Invoice_Number__c && !invoice) {
        problems.push(`Invoice ${o.Invoice_Number__c} not found in Kleer`);
      }
      if (o.Subscription_ID__c && !subscription) {
        problems.push(`Subscription ${o.Subscription_ID__c} not found in the admin app`);
      }
      const line = invoice?.lines.find((l) => l.articleNumber === o.Plan__c);
      if (invoice && !line) problems.push(`Invoice has no ${o.Plan__c} line`);
      if (line && line.quantity !== o.Number_of_Licenses__c) {
        problems.push(`Invoice has ${line.quantity} licences, the deal ${o.Number_of_Licenses__c}`);
      }
      if (invoice && o.Amount !== null && Math.abs(invoice.netAmount - o.Amount) > 0.01) {
        problems.push(`Invoice net ${invoice.netAmount}, the deal amount ${o.Amount}`);
      }
      if (subscription && subscription.seats !== o.Total_Licenses__c) {
        problems.push(
          `${subscription.id} has ${subscription.seats} seats, the deal ${o.Total_Licenses__c}`,
        );
      }
      return {
        opportunity: o,
        subscriptionId: o.Subscription_ID__c,
        invoice,
        credited,
        payment,
        problems,
      };
    });
}
