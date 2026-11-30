import type { Tone } from '@/components/ui';

export const kawachLabel = (s: string | null) =>
  s ? ({ pending_submission: 'Applied', submitted_to_insurer: 'With insurer', active: 'Active', expired: 'Expired', cancelled: 'Cancelled' } as Record<string, string>)[s] ?? s : 'Not enrolled';
export const kawachTone = (s: string | null): Tone =>
  s === 'active' ? 'ok' : s === 'expired' ? 'bad' : s && s !== 'cancelled' ? 'warn' : 'neutral';

export const WALLET_LABEL: Record<string, string> = {
  qr_scan: 'Coupon scan', life_store_redeem: 'Life Store', life_store_refund: 'Life Store refund', kawach_renewal: 'Kawach',
  kawach_refund: 'Kawach refund', admin_bonus: 'HQ bonus', admin_adjustment: 'HQ adjustment',
};
