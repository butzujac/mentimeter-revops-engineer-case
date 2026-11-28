/**
 * Loads what the rules need about one deal, from every system, through the
 * connectors. Kept apart from rules.ts so the rules stay pure.
 */
import { today } from '@/lib/clock';
import { adminApp, ConnectorError, kleer, salesforce, stripe } from '@/lib/connectors';
import type { DealContext } from './rules';

export const notFound = (error: unknown) => {
  if (error instanceof ConnectorError && error.status === 404) return null;
  throw error;
};

/** Everything about one deal, or null when Salesforce doesn't have it. */
export async function loadContext(opportunityId: string): Promise<DealContext | null> {
  const opportunity = await salesforce.getOpportunity(opportunityId).catch(notFound);
  if (!opportunity) return null;
  const [
    account,
    owner,
    billingContact,
    original,
    workspaces,
    subscriptions,
    kleerCustomers,
    kleerInvoices,
    stripeCustomers,
    stripeSubscriptions,
    pricebook,
    products,
  ] = await Promise.all([
    salesforce.getAccount(opportunity.AccountId).catch(notFound),
    salesforce.getUser(opportunity.OwnerId).catch(notFound),
    opportunity.Billing_Contact__c
      ? salesforce.getContact(opportunity.Billing_Contact__c).catch(notFound)
      : null,
    opportunity.Original_Opportunity__c
      ? salesforce.getOpportunity(opportunity.Original_Opportunity__c).catch(notFound)
      : null,
    adminApp.listWorkspaces(),
    adminApp.listSubscriptions(),
    kleer.findCustomers(),
    kleer.findInvoices({ foreignId: opportunity.Id }),
    stripe.findCustomers(),
    stripe.listSubscriptions(),
    salesforce.listPricebook(),
    salesforce.listProducts(),
  ]);
  const csm = account?.CSM__c ? await salesforce.getUser(account.CSM__c).catch(notFound) : null;
  return {
    opportunity,
    account,
    owner,
    csm,
    billingContact,
    original,
    workspaces,
    subscriptions,
    kleerCustomers,
    kleerInvoices,
    stripeCustomers,
    stripeSubscriptions,
    pricebook,
    products,
    today: today(),
  };
}
