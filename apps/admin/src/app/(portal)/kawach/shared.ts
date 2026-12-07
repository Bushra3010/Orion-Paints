import type { Tone } from '@/components/ui';

export const KAWACH_LABEL: Record<string, string> = {
  pending_submission: 'Applied', submitted_to_insurer: 'With insurer', active: 'Active', expired: 'Expired', cancelled: 'Cancelled', warning: 'Warning',
};

export const kawachTone = (s: string): Tone =>
  ({ pending_submission: 'warn', submitted_to_insurer: 'info', active: 'ok', expired: 'bad', cancelled: 'neutral', warning: 'warn' } as Record<string, Tone>)[s] ?? 'neutral';

/** Suraksha Kawach covers the registered painter only: cashless treatment up to ₹3,00,000 at the insurer's network hospitals. */
export const KAWACH_MIN_COVER = 10_000;
export const KAWACH_MAX_COVER = 300_000;
export const KAWACH_COVERS = 'Covers: the painter only (family not covered)';
export const KAWACH_PLAN = "Cashless medical treatment for the registered painter only, at our insurance partner's network (tie-up) hospitals";
