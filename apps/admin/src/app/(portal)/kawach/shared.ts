import type { Tone } from '@/components/ui';

export const KAWACH_LABEL: Record<string, string> = {
  pending_submission: 'Applied', submitted_to_insurer: 'With insurer', active: 'Active', expired: 'Expired', cancelled: 'Cancelled', warning: 'Warning',
};

export const kawachTone = (s: string): Tone =>
  ({ pending_submission: 'warn', submitted_to_insurer: 'info', active: 'ok', expired: 'bad', cancelled: 'neutral', warning: 'warn' } as Record<string, Tone>)[s] ?? 'neutral';
