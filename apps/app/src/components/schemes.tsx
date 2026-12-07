import type { ReactNode } from 'react';
import { imageSrc } from '@/lib/api';

/** Painter Schemes & Offers as the dealer and painter APIs return them. */
export type RewardType = 'trip' | 'gift' | 'tools' | 'other';
export type SchemeState = 'upcoming' | 'active' | 'ended';

/** A product whose scans count toward a scheme; a scheme with none counts every product. */
export interface SchemeProduct { id: string; sku: string; name: string; packSize: string; unit: string; category: string }

export interface SchemeBase {
  id: string; title: string; description: string | null; rewardType: RewardType; rewardDescription: string; bannerUrl: string | null;
  targetMetric: 'litres' | 'points'; targetValue: number; eligibleRegions: string[] | null; minKycVerified: boolean;
  startDate: string; endDate: string; status: 'published' | 'closed'; state: SchemeState; publishedAt: string | null; closedAt: string | null;
  /** Empty or missing = all products count. */
  products?: SchemeProduct[];
}

export interface Progress { value: number; target: number; percent: number; achieved: boolean; remaining: number; unit: 'L' | 'Pts' }

export interface PainterScheme extends SchemeBase {
  joined: boolean; joinedAt: string | null; progress: Progress; canJoin: boolean; blockers: { code: string; message: string }[];
}

export interface DealerScheme extends SchemeBase {
  decision: 'pending' | 'approved' | 'declined'; note: string | null; decidedAt: string | null; receivedAt: string; paintersJoined: number;
}

export const REWARD_ICON: Record<RewardType, string> = { trip: '✈️', gift: '🎁', tools: '🧰', other: '⭐' };
/** Used when HQ did not upload a banner. */
export const REWARD_GRADIENT: Record<RewardType, string> = {
  trip: 'from-navy via-navy-2 to-amber-brand',
  gift: 'from-amber-brand via-[#ff8a00] to-mango',
  tools: 'from-mango via-amber-brand to-orange-700',
  other: 'from-navy-2 via-orange-700 to-amber-brand',
};

/** Banner image, or a coloured gradient with the reward icon; `children` is overlaid at the bottom. */
export function SchemeBanner({ scheme, className = '', children }: { scheme: Pick<SchemeBase, 'bannerUrl' | 'rewardType'>; className?: string; children?: ReactNode }) {
  const src = imageSrc(scheme.bannerUrl);
  return (
    <div className={`relative overflow-hidden bg-gradient-to-br ${REWARD_GRADIENT[scheme.rewardType]} ${className}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <span aria-hidden className="absolute -right-2 -top-3 rotate-12 text-8xl opacity-90 drop-shadow-lg">{REWARD_ICON[scheme.rewardType]}</span>
      )}
      {children && <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-4 pb-3 pt-10 text-white">{children}</div>}
    </div>
  );
}

export function ProgressBar({ percent, achieved }: { percent: number; achieved: boolean }) {
  return (
    <div className="h-3 overflow-hidden rounded-full bg-slate-200/80" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full transition-[width] duration-700 ease-out ${achieved ? 'bg-emerald-500' : 'bg-gradient-to-r from-amber-brand to-mango'}`}
        style={{ width: `${Math.max(percent > 0 ? 3 : 0, percent)}%` }} />
    </div>
  );
}

/** "Orion Royale Luxury 20 L, Orion Classic 10 L", or null when every product counts. */
export const countsText = (s: Pick<SchemeBase, 'products'>) =>
  s.products?.length ? s.products.map((p) => `${p.name} ${p.packSize}`).join(', ') : null;

export const targetText = (s: Pick<SchemeBase, 'targetMetric' | 'targetValue'>) =>
  `${new Intl.NumberFormat('en-IN').format(s.targetValue)} ${s.targetMetric === 'litres' ? 'L' : 'points'}`;
