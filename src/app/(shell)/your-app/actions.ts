'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { type ActionResult, approveDeal, decideOnPo } from '@/lib/handoff/execute';
import { recheckAll, recheckDeal } from '@/lib/handoff/ingest';
import { runReminders, setOnboarding } from '@/lib/handoff/reminders';
import { readHandoff } from '@/lib/handoff/store';

/** Back to the section the user was on, with what happened. */
function done(formData: FormData, result: ActionResult, name?: string): never {
  revalidatePath('/', 'layout');
  const text = name ? `${name}: ${result.message}` : result.message;
  const view = String(formData.get('view') ?? '');
  const params = new URLSearchParams({ [result.ok ? 'ok' : 'error']: text });
  if (view) params.set('view', view);
  redirect(`/your-app?${params}`);
}

const nameOf = (id: string) => readHandoff().deals[id]?.name ?? id;

/** Re-reads one deal from Salesforce, without waiting for an event. */
export async function recheck(formData: FormData) {
  const id = String(formData.get('opportunityId') ?? '');
  if (id) await recheckDeal(id);
  revalidatePath('/your-app');
}

export async function recheckEverything() {
  await recheckAll();
  revalidatePath('/your-app');
}

export async function approve(formData: FormData) {
  const id = String(formData.get('opportunityId') ?? '');
  done(formData, await approveDeal(id), nameOf(id));
}

export async function approveAllReady(formData: FormData) {
  const ready = Object.values(readHandoff().deals).filter((d) => d.state === 'ready');
  const results = [];
  for (const deal of ready) results.push(await approveDeal(deal.opportunityId));
  const failed = results.filter((r) => !r.ok).length;
  done(formData, {
    ok: failed === 0,
    message: `Approved ${results.length - failed} of ${results.length} deals${failed ? `; ${failed} need a look` : ''}`,
  });
}

export async function decidePo(formData: FormData) {
  const id = String(formData.get('opportunityId') ?? '');
  const decision = formData.get('decision') === 'onboard' ? 'onboard' : 'stall';
  const reason = String(formData.get('reason') ?? '');
  done(formData, await decideOnPo(id, decision, reason), nameOf(id));
}

export async function sendReminders(formData: FormData) {
  const { po, onboarding, notDue, plans } = await runReminders();
  const next = plans
    .filter((p) => !p.due)
    .map((p) => `${p.name} (${p.kind === 'po' ? 'PO' : 'onboarding'}) on ${p.nextDate}`)
    .join(', ');
  done(formData, {
    ok: true,
    message:
      plans.length === 0
        ? 'Nothing is waiting for a PO or for onboarding'
        : `Sent ${po} PO reminder${po === 1 ? '' : 's'} (#finance-billing) and ${onboarding} onboarding reminder${onboarding === 1 ? '' : 's'} (#closed-won threads)${notDue ? `; not due yet: ${next}` : ''}`,
  });
}

export async function onboarding(formData: FormData) {
  const id = String(formData.get('opportunityId') ?? '');
  const action = formData.get('action') === 'delay' ? 'delay' : 'start';
  const until = String(formData.get('until') ?? '') || null;
  const reason = String(formData.get('reason') ?? '');
  done(formData, await setOnboarding(id, action, until, reason), nameOf(id));
}
