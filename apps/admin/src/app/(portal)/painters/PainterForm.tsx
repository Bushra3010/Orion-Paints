'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Field, Input, Modal, Select, toast } from '@/components/ui';
import { api } from '@/lib/api';
import type { Painter } from '@/lib/types';

const DOC_TYPES = ['Aadhaar', 'PAN', 'Voter ID', 'Driving Licence'];
interface DealerOption { id: string; name: string; code: string; city: string; region: string }

export function PainterForm({ painter, onClose, onSaved }: { painter: Painter | null; onClose: () => void; onSaved: (id: string) => void }) {
  const [dealers, setDealers] = useState<DealerOption[] | null>(null);
  const [f, setF] = useState({
    name: painter?.name ?? '', phone: painter?.phone ?? '', mappedDealerId: painter?.dealerId ?? '', city: painter?.city ?? '',
    address: painter?.address ?? '', pincode: painter?.pincode ?? '',
    kycDocType: painter?.kycDocType ?? 'Aadhaar', kycDocNumber: '',
    nomineeName: painter?.nomineeName ?? '', nomineeRelation: painter?.nomineeRelation ?? '', nomineePhone: painter?.nomineePhone ?? '',
    preferredLanguage: painter?.preferredLanguage ?? 'hi',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  useEffect(() => {
    api<{ dealers: DealerOption[] }>('/admin/painters/dealer-options').then((r) => setDealers(r.dealers)).catch((e) => setError(e.message));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const body: Record<string, unknown> = {
      name: f.name, phone: f.phone, mappedDealerId: f.mappedDealerId, city: f.city, address: f.address, pincode: f.pincode,
      nomineeName: f.nomineeName, nomineeRelation: f.nomineeRelation, nomineePhone: f.nomineePhone, preferredLanguage: f.preferredLanguage,
    };
    // The KYC number is only sent when typed, so editing other details never touches (or resets) KYC.
    if (f.kycDocNumber.trim()) Object.assign(body, { kycDocType: f.kycDocType, kycDocNumber: f.kycDocNumber.trim() });
    else if (!painter) Object.assign(body, { kycDocType: null });
    try {
      const r = painter
        ? await api<{ painter: Painter }>(`/admin/painters/${painter.id}`, { method: 'PATCH', body })
        : await api<{ painter: Painter }>('/admin/painters', { method: 'POST', body });
      toast(painter ? `${f.name} updated` : `${f.name} enrolled · KYC pending verification`);
      onSaved(r.painter.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open wide title={painter ? `Edit ${painter.name}` : 'Enroll New Painter'} onClose={onClose} footer={
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" form="painter-form" disabled={busy || !dealers}>{busy ? 'Saving…' : painter ? 'Save changes' : 'Enroll painter'}</Button>
      </>
    }>
      <form id="painter-form" onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
        <Field label="Full name"><Input required minLength={2} maxLength={120} value={f.name} onChange={set('name')} /></Field>
        <Field label="Mobile (used for app login)"><Input required inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="98XXXXXXXX" /></Field>
        <Field label="Mapped dealer" className="sm:col-span-2" hint="Only this dealer can scan coupons for the painter. Region follows the dealer.">
          <Select required value={f.mappedDealerId} onChange={set('mappedDealerId')} disabled={!dealers}>
            <option value="">{dealers ? 'Choose a dealer…' : 'Loading dealers…'}</option>
            {dealers?.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.code} · {d.city}</option>)}
          </Select>
        </Field>
        <Field label="City"><Input required minLength={2} value={f.city} onChange={set('city')} /></Field>
        <Field label="PIN code"><Input inputMode="numeric" pattern="[1-9][0-9]{5}" value={f.pincode} onChange={set('pincode')} /></Field>
        <Field label="Address" className="sm:col-span-2"><Input value={f.address} onChange={set('address')} maxLength={500} /></Field>

        <div className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500 sm:col-span-2">KYC document</div>
        <Field label="Document type">
          <Select value={f.kycDocType} onChange={set('kycDocType')}>{DOC_TYPES.map((d) => <option key={d}>{d}</option>)}</Select>
        </Field>
        <Field label="Document number" hint={painter?.kycDocNumber ? `On file: ${painter.kycDocType} ${painter.kycDocNumber}. Typing a new number resets KYC to pending.` : 'KYC stays pending until a verifier approves it.'}>
          <Input value={f.kycDocNumber} onChange={set('kycDocNumber')} className="font-mono" autoComplete="off" maxLength={60} />
        </Field>

        <div className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500 sm:col-span-2">Nominee (for Suraksha Kawach)</div>
        <Field label="Nominee name"><Input value={f.nomineeName} onChange={set('nomineeName')} maxLength={120} /></Field>
        <Field label="Relation"><Input value={f.nomineeRelation} onChange={set('nomineeRelation')} maxLength={60} placeholder="Wife, Son, Mother…" /></Field>
        <Field label="Nominee mobile"><Input inputMode="tel" value={f.nomineePhone} onChange={set('nomineePhone')} /></Field>
        <Field label="App language">
          <Select value={f.preferredLanguage} onChange={set('preferredLanguage')}><option value="hi">हिंदी (Hindi)</option><option value="en">English</option></Select>
        </Field>
      </form>
    </Modal>
  );
}
