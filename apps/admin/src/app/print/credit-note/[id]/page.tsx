import { Suspense } from 'react';
import { Statement } from './Statement';

export default function CreditNoteStatementPage() {
  return (
    <Suspense fallback={<p className="p-8 text-slate-400">Loading…</p>}>
      <Statement />
    </Suspense>
  );
}
