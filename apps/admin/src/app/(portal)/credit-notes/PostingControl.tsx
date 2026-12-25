'use client';

import { useState } from 'react';
import { ConfirmDialog, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { CnPostingMode, CnSettings } from '@/lib/types';

const OPTIONS: { value: CnPostingMode; label: string; hint: string }[] = [
  { value: 'approval', label: 'Needs admin approval', hint: 'A day’s CN posts to the party ledger when an approver approves it' },
  { value: 'auto', label: 'Automatic (post each day)', hint: 'Every finished day’s CN is approved and posted by itself' },
];

/** "CN posting" switch: approval-gated vs automatic daily posting of Party CNs to the dealer's ledger. */
export function PostingControl({ settings, canChange, onChanged }: { settings: CnSettings | null; canChange: boolean; onChanged: () => void }) {
  const [pending, setPending] = useState<CnPostingMode | null>(null);
  const [busy, setBusy] = useState(false);
  const mode = settings?.postingMode;

  async function save() {
    if (!pending) return;
    setBusy(true);
    try {
      const r = await api<{ settings: CnSettings; autoPosted: number }>('/admin/credit-notes/settings', { method: 'PATCH', body: { postingMode: pending } });
      toast(r.settings.postingMode === 'auto'
        ? `Automatic posting on${r.autoPosted ? ` · ${r.autoPosted} credit note${r.autoPosted === 1 ? '' : 's'} posted now` : ''}`
        : 'CN posting now needs admin approval');
      setPending(null);
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="cn-posting-title" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3">
      <div className="min-w-0">
        <h2 id="cn-posting-title" className="text-sm font-semibold text-ink">CN posting</h2>
        <p className="text-xs text-slate-500">
          {!settings ? 'Loading…' : OPTIONS.find((o) => o.value === mode)?.hint}
          {settings?.updatedBy && <> · changed by {settings.updatedBy}, {formatDateTime(settings.updatedAt)}</>}
          {settings && !canChange && <> · only approvers (creditNotes.approve) can change this</>}
        </p>
      </div>
      <div role="radiogroup" aria-labelledby="cn-posting-title" className="inline-flex rounded-md border border-slate-300 bg-white p-0.5">
        {OPTIONS.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={mode === o.value} disabled={!settings || !canChange || busy}
            onClick={() => { if (o.value !== mode) setPending(o.value); }}
            className={`h-8 whitespace-nowrap rounded px-3 text-xs font-semibold transition-colors disabled:cursor-not-allowed ${mode === o.value ? 'bg-navy text-white' : 'text-slate-600 hover:bg-slate-100 disabled:hover:bg-transparent disabled:opacity-60'}`}>
            {o.label}
          </button>
        ))}
      </div>

      <ConfirmDialog
        open={pending !== null}
        tone="primary"
        busy={busy}
        title={pending === 'auto' ? 'Turn on automatic CN posting?' : 'Require admin approval for CN posting?'}
        confirmLabel={pending === 'auto' ? 'Post automatically' : 'Require approval'}
        message={pending === 'auto' ? (
          <div className="space-y-2">
            <p>Once a day is over, each dealer’s Party CN for that day is <strong>approved at its current amount and posted to the dealer’s party ledger</strong> without anyone reviewing it. The credit clears the dealer’s oldest open bills.</p>
            <p><strong>This also runs right now</strong> for every finished day still in draft or under verification. Disputed CNs are left for a person, and today’s CN keeps collecting scans until the day ends.</p>
            <p>Posted CNs cannot be sent back — corrections then need a ledger adjustment.</p>
          </div>
        ) : (
          <p>From now on a day’s CN posts to the dealer’s party ledger only after it is submitted for verification and approved by a different person within their approval limit (a Super Admin can also approve their own). CNs already posted stay posted.</p>
        )}
        onConfirm={save}
        onClose={() => setPending(null)}
      />
    </section>
  );
}
