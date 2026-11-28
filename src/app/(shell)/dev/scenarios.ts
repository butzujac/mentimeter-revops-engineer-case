/**
 * Changes a rep makes in Salesforce, to try the hand-off with live events.
 * Each is a PATCH to the mock Salesforce API, which publishes the event the
 * Dev tools page then sends to the webhook.
 */
export interface Scenario {
  id: string;
  title: string;
  why: string;
  object: 'opportunities' | 'accounts';
  recordId: string;
  body: Record<string, string | number | boolean | null>;
  expect: string[];
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'kessler-po',
    title: 'Kessler: the PO arrives',
    why: 'Kessler closed without the PO its account requires. Try it before and after finance decides (Your app → Missing PO).',
    object: 'opportunities',
    recordId: '006Wb0000000lqRAAK',
    body: { PO_Number__c: 'PO-4711' },
    expect: [
      'A new opportunity.updated event (PO_Number__c) appears above. Click Send next to webhook.',
      'No decision yet: Kessler moves to Ready, and #finance-billing gets "🟢 ready to approve".',
      'Stalled or onboarding started: the invoice is created and sent once, with PO-4711, and #finance-billing gets "📨 PO arrived".',
    ],
  },
  {
    id: 'alpenblick-account',
    title: 'Alpenblick: the rep adds the invoice email and VAT number',
    why: 'A German customer with neither, so Kleer would charge Swedish VAT. Account fields publish an event per won deal.',
    object: 'accounts',
    recordId: '001Wb0000000dbXAAG',
    body: { Invoice_Email__c: 'rechnung@alpenblick.example', VAT_Number__c: 'DE123456789' },
    expect: [
      'A new opportunity.updated event (Account.Invoice_Email__c, Account.VAT_Number__c). Send it.',
      'Alpenblick moves from Blocked to Ready; #finance-billing lists what was fixed.',
    ],
  },
  {
    id: 'arcadia-vat',
    title: 'Arcadia: the rep corrects a malformed VAT number',
    why: '"FR 12 3456" is present but not a valid French VAT number.',
    object: 'accounts',
    recordId: '001Wb0000000yCnAAQ',
    body: { VAT_Number__c: 'FR12345678901' },
    expect: ['Send the new event: Arcadia moves from Blocked to Ready.'],
  },
  {
    id: 'corvid-licences',
    title: 'Corvid: the rep settles the licence count',
    why: 'The deal said 10 licences, the line item 8. The rep confirms 8 in Salesforce, the source of truth.',
    object: 'opportunities',
    recordId: '006Wb0000000w94AAP',
    body: { Number_of_Licenses__c: 8 },
    expect: ['Send the new event: Corvid moves from Blocked to Ready ("Licence count fixed").'],
  },
  {
    id: 'lindqvist-won',
    title: 'Lindqvist: a deal in Proposal is closed',
    why: "A new Closed Won deal, not in this week's seeded events.",
    object: 'opportunities',
    recordId: '006Wb0000000bXoAAF',
    body: { StageName: 'Closed Won' },
    expect: [
      'A new opportunity.closed_won event. Send it.',
      'Lindqvist appears in Your app, checked like any other deal, with a reply in #closed-won.',
    ],
  },
  {
    id: 'kessler-reopen',
    title: 'Kessler: the deal is reopened',
    why: 'Moving a won deal out of Closed Won.',
    object: 'opportunities',
    recordId: '006Wb0000000lqRAAK',
    body: { StageName: 'Negotiation' },
    expect: [
      'A new opportunity.reopened event. Send it: Kessler moves to Withdrawn.',
      'If it was already billed, the card says finance must credit it by hand.',
    ],
  },
];

export function curlFor(scenario: Scenario, base = 'http://localhost:3000'): string {
  return [
    `curl -X PATCH ${base}/api/mock/salesforce/${scenario.object}/${scenario.recordId} \\`,
    `  -H 'content-type: application/json' \\`,
    `  -d '${JSON.stringify(scenario.body)}'`,
  ].join('\n');
}
