import type { Tone } from '@/components/ui';

export const KAWACH_LABEL: Record<string, string> = {
  pending_submission: 'Applied', submitted_to_insurer: 'With insurer', active: 'Active', expired: 'Expired', cancelled: 'Cancelled', warning: 'Warning',
};

export const kawachTone = (s: string): Tone =>
  ({ pending_submission: 'warn', submitted_to_insurer: 'info', active: 'ok', expired: 'bad', cancelled: 'neutral', warning: 'warn' } as Record<string, Tone>)[s] ?? 'neutral';

export const MEMBER_LABEL: Record<string, string> = { spouse: 'Spouse', son: 'Son', daughter: 'Daughter' };

/** Whole years between a YYYY-MM-DD birth date and `on` (YYYY-MM-DD). */
export function ageOn(dob: string, on: string) {
  const [y, m, d] = dob.split('-').map(Number);
  const [oy, om, od] = on.split('-').map(Number);
  return oy - y - (om < m || (om === m && od < d) ? 1 : 0);
}
