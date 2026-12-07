import type { Tone } from '@/components/ui';
import { imageSrc } from '@/lib/types';

export type RewardType = 'trip' | 'gift' | 'tools' | 'other';
export type SchemeState = 'draft' | 'upcoming' | 'active' | 'ended';

/** A product whose scans count toward a scheme. A scheme with none counts every product. */
export interface SchemeProduct { id: string; sku: string; name: string; packSize: string; unit: string; category: string }

export interface Scheme {
  id: string; title: string; description: string | null; rewardType: RewardType; rewardDescription: string; bannerUrl: string | null;
  targetMetric: 'litres' | 'points'; targetValue: number; eligibleRegions: string[] | null; minKycVerified: boolean;
  startDate: string; endDate: string; status: 'draft' | 'published' | 'closed'; state: SchemeState;
  publishedAt: string | null; closedAt: string | null; createdAt: string; updatedAt: string; createdByName?: string | null;
  products?: SchemeProduct[];
}

export interface SchemeListItem extends Scheme {
  dealersApproved: number; dealersPending: number; dealersDeclined: number; participants: number; achievers: number;
}

export interface Progress { value: number; target: number; percent: number; achieved: boolean; remaining: number; unit: 'L' | 'Pts' }

export interface SchemeDetailData {
  scheme: Scheme;
  stats: { dealersApproved: number; dealersPending: number; dealersDeclined: number; participants: number; achievers: number };
  dealers: { dealerId: string; code: string; name: string; city: string; region: string; dealerStatus: string; status: 'pending' | 'approved' | 'declined';
    note: string | null; decidedAt: string | null; sentAt: string; painters: number; joined: number }[];
  participants: { painterId: string; name: string; phone: string; city: string; region: string; kycStatus: string; painterStatus: string;
    dealerId: string | null; dealerCode: string | null; dealerName: string | null; joinedAt: string; progress: Progress }[];
}

export const REWARD_LABEL: Record<RewardType, string> = { trip: 'Trip', gift: 'Special gift', tools: 'Tools', other: 'Other' };
export const REWARD_ICON: Record<RewardType, string> = { trip: '✈️', gift: '🎁', tools: '🧰', other: '⭐' };
/** Shown when a scheme has no banner image. */
export const REWARD_GRADIENT: Record<RewardType, string> = {
  trip: 'from-sky-500 to-indigo-700',
  gift: 'from-pink-500 to-rose-700',
  tools: 'from-amber-400 to-orange-600',
  other: 'from-emerald-500 to-teal-700',
};

export const STATE_TONE: Record<SchemeState, Tone> = { draft: 'neutral', upcoming: 'info', active: 'ok', ended: 'neutral' };
export const DECISION_TONE: Record<string, Tone> = { approved: 'ok', pending: 'warn', declined: 'bad' };

export const targetLabel = (s: Pick<Scheme, 'targetMetric' | 'targetValue'>) =>
  `${new Intl.NumberFormat('en-IN').format(s.targetValue)} ${s.targetMetric === 'litres' ? 'L' : 'points'}`;

export const productLabel = (p: Pick<SchemeProduct, 'name' | 'packSize'>) => `${p.name} ${p.packSize}`;
/** "Counts: Orion Royale Luxury 20 L, …" — or every product when none was picked. */
export const productsLabel = (ps: SchemeProduct[] | undefined) => (ps?.length ? ps.map(productLabel).join(', ') : 'All products');

export const regionsLabel = (r: string[] | null) => (r && r.length ? r.join(', ') : 'All regions');

export function SchemeBanner({ scheme, className = '', big = false }: { scheme: Pick<Scheme, 'bannerUrl' | 'rewardType' | 'title'>; className?: string; big?: boolean }) {
  const src = imageSrc(scheme.bannerUrl);
  return (
    <div className={`relative overflow-hidden bg-gradient-to-br ${REWARD_GRADIENT[scheme.rewardType]} ${className}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="h-full w-full object-cover" />
      ) : (
        <div className="grid h-full w-full place-items-center">
          <span aria-hidden className={big ? 'text-6xl drop-shadow' : 'text-2xl'}>{REWARD_ICON[scheme.rewardType]}</span>
        </div>
      )}
    </div>
  );
}
