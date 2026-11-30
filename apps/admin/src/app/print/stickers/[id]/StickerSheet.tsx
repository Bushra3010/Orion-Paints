'use client';

import { useParams } from 'next/navigation';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { formatNum } from '@/lib/format';
import type { Batch } from '@/lib/types';

const PER_SHEET = 24; // 3 × 8 on A4
const SHEETS_PER_VIEW = 4;
const PAGE = PER_SHEET * SHEETS_PER_VIEW;

interface Code { serialNumber: string; token: string; status: string }

export function StickerSheet() {
  const { id } = useParams<{ id: string }>();
  const [batch, setBatch] = useState<Batch | null>(null);
  const [page, setPage] = useState(1);
  const [rendered, setRendered] = useState<{ page: number; items: (Code & { svg: string })[] } | null>(null);
  const stickers = rendered?.page === page ? rendered.items : null;
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ batch: Batch }>(`/admin/qr-batches/${id}`).then((r) => setBatch(r.batch)).catch((e) => setError(e.message));
  }, [id]);

  useEffect(() => {
    api<{ codes: Code[] }>(`/admin/qr-codes?batchId=${id}&page=${page}&pageSize=${PAGE}`)
      .then(async (r) => {
        const items = await Promise.all(
          r.codes.map(async (c) => ({ ...c, svg: await QRCode.toString(c.token, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }) })),
        );
        setRendered({ page, items });
      })
      .catch((e) => setError(e.message));
  }, [id, page]);

  if (error) return <p className="p-8 text-bad">{error}</p>;
  if (!batch) return <p className="p-8 text-slate-400">Loading…</p>;
  const pages = Math.ceil(batch.totalQrCount / PAGE);
  const first = (page - 1) * PAGE + 1;
  const sheets = stickers ? Array.from({ length: Math.ceil(stickers.length / PER_SHEET) }, (_, i) => stickers.slice(i * PER_SHEET, (i + 1) * PER_SHEET)) : [];

  return (
    <div className="min-h-screen bg-slate-200 print:bg-white">
      <style>{`@page { size: A4; margin: 8mm; }`}</style>
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-slate-300 bg-white px-6 py-3">
        <div className="mr-auto">
          <div className="font-bold text-navy">Sticker preview · Batch <span className="font-mono">{batch.batchNumber}</span></div>
          <div className="text-xs text-slate-500">{batch.productName} {batch.packSize} · {formatNum(batch.totalQrCount)} codes · status {batch.status}. For full print runs send the CSV export to the printing vendor.</div>
        </div>
        <label className="text-xs font-semibold text-slate-600">
          Stickers{' '}
          <select value={page} onChange={(e) => setPage(Number(e.target.value))} className="ml-1 h-8 rounded border border-slate-300 px-2 font-mono">
            {Array.from({ length: pages }, (_, i) => (
              <option key={i} value={i + 1}>{formatNum(i * PAGE + 1)}–{formatNum(Math.min((i + 1) * PAGE, batch.totalQrCount))}</option>
            ))}
          </select>
        </label>
        <button onClick={() => window.print()} className="h-9 rounded-md bg-mango px-4 font-semibold text-navy">Print {sheets.length} sheet{sheets.length === 1 ? '' : 's'}</button>
      </div>

      {!stickers ? <p className="p-8 text-slate-500">Rendering QR codes from #{formatNum(first)}…</p> : (
        <div className="flex flex-col items-center gap-6 py-6 print:block print:p-0">
          {sheets.map((sheet, si) => (
            <div key={si} className="grid w-[194mm] grid-cols-3 gap-[3mm] bg-white p-[3mm] shadow print:break-after-page print:shadow-none">
              {sheet.map((s) => (
                <div key={s.serialNumber} className="flex h-[33mm] items-center gap-[2.5mm] overflow-hidden rounded-[2mm] border border-dashed border-slate-400 p-[2mm]">
                  <div className="h-[27mm] w-[27mm] shrink-0 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: s.svg }} />
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="text-[7pt] font-black tracking-wide text-navy">ORION PAINTS</div>
                    <div className="mt-[0.5mm] inline-block rounded-sm bg-mango px-[1mm] text-[6.5pt] font-bold text-navy">SCRATCH &amp; WIN</div>
                    <div className="mt-[1mm] truncate text-[6.5pt] text-slate-700">{batch.productName}</div>
                    <div className="text-[6.5pt] text-slate-700">{batch.packSize}</div>
                    <div className="mt-[1mm] break-all font-mono text-[5.5pt] text-slate-600">{s.serialNumber}</div>
                    {s.status !== 'active' && <div className="text-[6pt] font-bold uppercase text-bad">{s.status}</div>}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
