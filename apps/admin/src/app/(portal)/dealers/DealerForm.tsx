'use client';

import { useState, type FormEvent } from 'react';
import { useStaff } from '@/components/session';
import { Alert, Button, Field, Input, Modal, Select, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { DEALER_REGIONS, districtKey, type Dealer, type SalesmanOption } from '@/lib/types';

export function DealerForm({ dealer, salesmen, onClose, onSaved }: {
  dealer: Dealer | null; salesmen: SalesmanOption[]; onClose: () => void; onSaved: () => void;
}) {
  const me = useStaff();
  // 'auto' follows the district; anything else is a hand-picked salesman ('' = nobody).
  const [salesman, setSalesman] = useState(dealer?.salesmanOverride ? dealer.salesmanId ?? '' : 'auto');
  const [f, setF] = useState({
    code: dealer?.code ?? '', name: dealer?.name ?? '', contactPerson: dealer?.contactPerson ?? '', phone: dealer?.phone ?? '',
    email: dealer?.email ?? '', region: dealer?.region ?? 'North', state: dealer?.state ?? '', city: dealer?.city ?? '',
    address: dealer?.address ?? '', creditLimit: String(dealer?.creditLimit ?? 500000), creditDays: String(dealer?.creditDays ?? 60),
    latitude: dealer?.latitude != null ? String(dealer.latitude) : '', longitude: dealer?.longitude != null ? String(dealer.longitude) : '',
    district: dealer?.district ?? '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const district = f.district.trim() || f.city.trim();
  const districtSalesman = district ? salesmen.find((s) => s.districts.some((d) => districtKey(d) === districtKey(district))) : undefined;
  const allDistricts = [...new Set(salesmen.flatMap((s) => s.districts))].sort();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const body = {
      ...f,
      district: district || undefined,
      // Salesmen cannot reassign dealers; HQ chooses auto (by district) or a specific salesman.
      ...(me?.is_salesman ? {} : { salesmanId: salesman === 'auto' ? 'auto' : salesman || null }),
      email: f.email || null,
      address: f.address || null,
      creditLimit: Number(f.creditLimit),
      creditDays: Math.round(Number(f.creditDays)),
      latitude: f.latitude === '' ? null : Number(f.latitude),
      longitude: f.longitude === '' ? null : Number(f.longitude),
    };
    try {
      if (dealer) await api(`/admin/dealers/${dealer.id}`, { method: 'PATCH', body });
      else await api('/admin/dealers', { method: 'POST', body });
      toast(dealer ? `${f.name} updated` : `${f.name} added`);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open wide title={dealer ? `Edit ${dealer.name}` : 'Add New Dealer'} onClose={onClose} footer={
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" form="dealer-form" disabled={busy}>{busy ? 'Saving…' : 'Save dealer'}</Button>
      </>
    }>
      <form id="dealer-form" onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
        <Field label="Dealer code" hint="Also the party code in Accounts"><Input required value={f.code} onChange={(e) => setF((x) => ({ ...x, code: e.target.value.toUpperCase() }))} className="font-mono" maxLength={40} /></Field>
        <Field label="Credit limit (₹)" hint={dealer ? 'Available credit is recalculated from the party ledger' : undefined}><Input required type="number" min={0} step="0.01" value={f.creditLimit} onChange={set('creditLimit')} /></Field>
        <Field label="Credit days" hint="Each bill falls due this many days after the bill date (payment reminders)"><Input required type="number" min={0} max={365} step={1} value={f.creditDays} onChange={set('creditDays')} /></Field>
        <Field label="Firm name (as in Tally party ledger)" className="sm:col-span-2"><Input required value={f.name} onChange={set('name')} maxLength={160} /></Field>
        <Field label="Contact person"><Input required value={f.contactPerson} onChange={set('contactPerson')} maxLength={120} /></Field>
        <Field label="Mobile (used for app login)"><Input required inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="98XXXXXXXX" /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={set('email')} /></Field>
        <Field label="Region">
          <Select value={f.region} onChange={set('region')}>{DEALER_REGIONS.map((r) => <option key={r}>{r}</option>)}</Select>
        </Field>
        <Field label="State"><Input required value={f.state} onChange={set('state')} /></Field>
        <Field label="City"><Input required value={f.city} onChange={set('city')} /></Field>
        <Field label="District" hint="Dealers are mapped to salesmen district-wise. Leave blank to use the city.">
          <Input value={f.district} onChange={set('district')} placeholder={f.city || 'District'} list="dealer-districts" maxLength={80} />
          <datalist id="dealer-districts">{allDistricts.map((d) => <option key={d} value={d} />)}</datalist>
        </Field>
        {!me?.is_salesman && (
          <Field label="Salesman" hint={salesman === 'auto'
            ? districtSalesman ? `Auto: ${districtSalesman.name} covers ${district}` : `No salesman covers ${district || 'this district'} yet`
            : 'Picked by hand: stays even if the district changes'}>
            <Select value={salesman} onChange={(e) => setSalesman(e.target.value)} aria-label="Salesman">
              <option value="auto">Auto (by district){districtSalesman ? ` — ${districtSalesman.name}` : ''}</option>
              {salesmen.filter((s) => s.status === 'active').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              {dealer?.salesmanOverride && dealer.salesmanId && !salesmen.some((s) => s.id === dealer.salesmanId && s.status === 'active') && (
                <option value={dealer.salesmanId}>{dealer.salesmanName ?? 'Current salesman'} (inactive)</option>
              )}
              <option value="">No salesman</option>
            </Select>
          </Field>
        )}
        <Field label="Shop address" className="sm:col-span-2"><Input value={f.address} onChange={set('address')} maxLength={500} /></Field>
        <Field label="Shop latitude" hint="Used for the 50 km geo-fraud check"><Input type="number" step="any" value={f.latitude} onChange={set('latitude')} /></Field>
        <Field label="Shop longitude"><Input type="number" step="any" value={f.longitude} onChange={set('longitude')} /></Field>
      </form>
    </Modal>
  );
}
