'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { type ActionResult, approveDeal, decideOnPo } from '@/lib/handoff/execute';
import { recheckAll, recheckDeal } from '@/lib/handoff/ingest';
import { readHandoff } from '@/lib/handoff/store';

function done(result: ActionResult, name?: string): never {
  revalidatePath('/', 'layout');
  const text = name ? `${name}: ${result.message}` : result.message;
  redirect(`/your-app?${new URLSearchParams({ [result.ok ? 'ok' : 'error']: text })}`);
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
  done(await approveDeal(id), nameOf(id));
}

export async function approveAllReady() {
  const ready = Object.values(readHandoff().deals).filter((d) => d.state === 'ready');
  const results = [];
  for (const deal of ready) results.push(await approveDeal(deal.opportunityId));
  const failed = results.filter((r) => !r.ok).length;
  done({
    ok: failed === 0,
    message: `Approved ${results.length - failed} of ${results.length} deals${failed ? `; ${failed} need a look` : ''}`,
  });
}

export async function decidePo(formData: FormData) {
  const id = String(formData.get('opportunityId') ?? '');
  const decision = formData.get('decision') === 'onboard' ? 'onboard' : 'stall';
  const reason = String(formData.get('reason') ?? '');
  done(await decideOnPo(id, decision, reason), nameOf(id));
}
