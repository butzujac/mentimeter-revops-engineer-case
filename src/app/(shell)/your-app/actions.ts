'use server';

import { revalidatePath } from 'next/cache';
import { recheckAll, recheckDeal } from '@/lib/handoff/ingest';

/** Re-reads one deal from Salesforce, without waiting for an event. */
export async function recheck(formData: FormData) {
  const id = formData.get('opportunityId');
  if (typeof id === 'string' && id) await recheckDeal(id);
  revalidatePath('/your-app');
}

export async function recheckEverything() {
  await recheckAll();
  revalidatePath('/your-app');
}
