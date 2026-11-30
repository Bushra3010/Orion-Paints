import type { Tone } from '@/components/ui';

export interface FraudAlert {
  id: string; type: string; severity: number; targetEntity: string; details: string; status: string; resolution: string | null;
  actionTaken: string | null; notes: string | null; createdAt: string; resolvedAt: string | null; resolvedBy: string | null;
  dealerId: string | null; dealerName: string | null; dealerCode: string | null; dealerCity: string | null; dealerRegion: string | null; dealerStatus: string | null;
  painterId: string | null; painterName: string | null; painterPhone: string | null; painterStatus: string | null;
  qrCodeId: string | null; qrStatus: string | null; batchId: string | null; batchNumber: string | null; batchStatus: string | null;
}

export const ALERT_LABEL: Record<string, string> = {
  duplicate_attempt: 'Duplicate scan',
  velocity_spike: 'Velocity spike',
  geo_mismatch: 'Location mismatch',
  blocked_batch: 'Blocked batch scanned',
  unauthorized_dealer: 'Dealer on hold scanning',
};

export const severityTone = (s: number): Tone => (s >= 90 ? 'bad' : s >= 80 ? 'warn' : 'info');
