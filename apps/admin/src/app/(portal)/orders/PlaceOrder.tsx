'use client';

import { useEffect, useState } from 'react';
import { PickedLines, ProductPicker, type PickedLine } from '@/components/ProductPicker';
import { useStaff } from '@/components/session';
import { Alert, Button, Field, Input, Modal, Select, Spinner, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { formatINR } from '@/lib/format';
import type { CatalogFamily, FactoryOrder } from '@/lib/types';

interface DealerOpt { id: string; name: string; code: string; city: string; status: string }
interface CatalogResponse {
  families: CatalogFamily[];
  dealer: { id: string; name: string; status: string; creditAvailable: number; creditLimit: number; deliveryAddress: string | null } | null;
}

/** A salesman (for their own dealers) or HQ places a factory order on a dealer's behalf. */
export function PlaceOrder({ onClose, onPlaced }: { onClose: () => void; onPlaced: (o: FactoryOrder) => void }) {
  const staff = useStaff();
  const [dealers, setDealers] = useState<DealerOpt[] | null>(null);
  const [dealerId, setDealerId] = useState('');
  const [cat, setCat] = useState<CatalogResponse | null>(null);
  const [lines, setLines] = useState<PickedLine[]>([]);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ dealers: DealerOpt[] }>('/admin/dealers?status=active').then((r) => setDealers(r.dealers)).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!dealerId) return;
    api<CatalogResponse>(`/admin/orders/catalog?dealerId=${dealerId}`).then((r) => { setCat(r); setAddress(r.dealer?.deliveryAddress ?? ''); }).catch((e) => setError(e.message));
  }, [dealerId]);

  const total = lines.reduce((a, l) => a + l.dealerPrice * l.quantity, 0);
  const over = cat?.dealer ? total > Number(cat.dealer.creditAvailable) : false;

  async function place() {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ order: FactoryOrder }>('/admin/orders', { method: 'POST', body: {
        dealerId, deliveryAddress: address, items: lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
      } });
      toast(`Order ${r.order.orderNumber} placed for ${r.order.dealerName}`);
      onPlaced(r.order);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open wide title="Place order for a dealer" onClose={onClose} footer={
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={busy || !lines.length || over || address.trim().length < 10} onClick={place}>{busy ? 'Placing…' : `Place order · ${formatINR(total)}`}</Button>
      </>
    }>
      <div className="space-y-3">
        {error && <Alert>{error}</Alert>}
        <Field label={staff?.is_salesman ? 'Dealer (your assigned dealers)' : 'Dealer'}>
          <Select value={dealerId} onChange={(e) => { setDealerId(e.target.value); setLines([]); setCat(null); }} disabled={!dealers}>
            <option value="">{dealers ? 'Select dealer…' : 'Loading…'}</option>
            {dealers?.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.code} · {d.city}</option>)}
          </Select>
        </Field>
        {dealerId && !cat && <Spinner />}
        {cat?.dealer && (
          <>
            <div className="flex flex-wrap gap-3 text-xs">
              <span className="rounded-md bg-slate-50 px-2 py-1">Credit available <b className="font-mono">{formatINR(cat.dealer.creditAvailable, true)}</b></span>
              <span className="rounded-md bg-slate-50 px-2 py-1">Order is recorded as placed by <b>{staff?.name}</b> ({staff?.is_salesman ? 'Salesman' : 'HQ'})</span>
            </div>
            <ProductPicker families={cat.families} onAdd={(l) => setLines((ls) => [...ls, l])} />
            <PickedLines lines={lines} onRemove={(i) => setLines((ls) => ls.filter((_, j) => j !== i))} />
            {over && <Alert>This order is {formatINR(total - Number(cat.dealer.creditAvailable))} over the dealer’s available credit.</Alert>}
            <Field label="Delivery address"><Input value={address} minLength={10} onChange={(e) => setAddress(e.target.value)} placeholder="Shop / godown address with PIN" /></Field>
          </>
        )}
      </div>
    </Modal>
  );
}
