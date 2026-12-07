'use client';

import { useEffect, useState, type KeyboardEvent } from 'react';
import { Badge, Field, Input } from '@/components/ui';
import { api } from '@/lib/api';
import { districtKey } from '@/lib/types';
import type { DistrictPreview, KnownDistrict } from './shared';

/**
 * District tag input for a salesman, with suggestions from known districts and a live preview of the dealers
 * that will be mapped to them (and any district another salesman already covers).
 */
export function DistrictPicker({ userId, value, onChange }: { userId: string | null; value: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const [known, setKnown] = useState<KnownDistrict[]>([]);
  const [preview, setPreview] = useState<DistrictPreview | null>(null);

  useEffect(() => {
    api<{ districts: KnownDistrict[] }>('/admin/staff/districts').then((r) => setKnown(r.districts)).catch(() => undefined);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => {
      const q = new URLSearchParams({ districts: value.join(',') });
      if (userId) q.set('userId', userId);
      api<DistrictPreview>(`/admin/staff/district-preview?${q}`).then(setPreview).catch(() => undefined);
    }, 250);
    return () => clearTimeout(t);
  }, [value, userId]);

  const add = (raw: string) => {
    const names = raw.split(',').map((s) => s.trim().replace(/\s+/g, ' ')).filter((s) => s.length >= 2);
    const next = [...value];
    for (const n of names) if (!next.some((d) => districtKey(d) === districtKey(n))) next.push(n);
    onChange(next);
    setDraft('');
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === 'Enter' || e.key === ',') && draft.trim()) {
      e.preventDefault();
      add(draft);
    } else if (e.key === 'Backspace' && !draft && value.length) {
      onChange(value.slice(0, -1));
    }
  };
  const taken = new Map((preview?.conflicts ?? []).map((c) => [districtKey(c.district), c.salesmanName]));
  const mapped = preview?.dealers.filter((d) => d.willMap) ?? [];
  const kept = preview?.dealers.filter((d) => !d.willMap) ?? [];

  return (
    <div className="space-y-2 rounded-md border border-slate-200 p-3">
      <Field label="Districts covered" hint="Type a district and press Enter. Every dealer in these districts is mapped to this salesman, who sees only those dealers.">
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2 py-1.5">
          {value.map((d) => (
            <span key={d} className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ring-1 ${taken.has(districtKey(d)) ? 'bg-red-50 text-red-800 ring-red-600/20' : 'bg-amber-50 text-amber-900 ring-amber-600/20'}`}>
              {d}
              <button type="button" aria-label={`Remove ${d}`} className="text-slate-500 hover:text-red-700" onClick={() => onChange(value.filter((x) => x !== d))}>×</button>
            </span>
          ))}
          <Input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} onBlur={() => draft.trim() && add(draft)}
            list="known-districts" placeholder={value.length ? 'Add another…' : 'e.g. Jaipur'} aria-label="Add district"
            className="min-w-40 flex-1 border-0 px-1 py-0.5 shadow-none focus:ring-0" />
          <datalist id="known-districts">
            {known.filter((k) => !value.some((d) => districtKey(d) === districtKey(k.district))).map((k) => (
              <option key={k.district} value={k.district}
                label={`${k.dealers} dealer${k.dealers === 1 ? '' : 's'}${k.salesmanName && k.salesmanId !== userId ? ` · ${k.salesmanName}` : ''}`} />
            ))}
          </datalist>
        </div>
      </Field>
      {preview && preview.conflicts.length > 0 && (
        <p className="text-xs text-red-700">
          Already covered by another salesman: {preview.conflicts.map((c) => `${c.district} (${c.salesmanName})`).join(', ')}. Remove them or free them first.
        </p>
      )}
      {value.length > 0 && preview && (
        <div className="text-xs">
          <div className="mb-1 font-semibold text-slate-600">{mapped.length} dealer{mapped.length === 1 ? '' : 's'} will be mapped to this salesman</div>
          {mapped.length > 0 && (
            <ul className="max-h-40 divide-y divide-slate-100 overflow-y-auto rounded border border-slate-100">
              {mapped.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2 px-2 py-1">
                  <span><span className="font-medium text-navy">{d.name}</span> <span className="font-mono text-slate-500">{d.code}</span></span>
                  <span className="text-slate-500">{d.district}{d.salesmanName && d.salesmanId !== userId && <> · from {d.salesmanName}</>}</span>
                </li>
              ))}
            </ul>
          )}
          {kept.length > 0 && (
            <p className="mt-1 text-slate-500">
              {kept.length} dealer{kept.length === 1 ? '' : 's'} in these districts keep a hand-picked salesman: {kept.map((d) => `${d.name} (${d.salesmanName ?? 'none'})`).join(', ')}{' '}
              <Badge tone="neutral">manual</Badge>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
