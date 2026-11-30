import { Suspense } from 'react';
import { StickerSheet } from './StickerSheet';

export default function StickersPage() {
  return (
    <Suspense fallback={<p className="p-8 text-slate-400">Loading…</p>}>
      <StickerSheet />
    </Suspense>
  );
}
