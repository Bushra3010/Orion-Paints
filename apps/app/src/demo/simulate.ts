/**
 * Simulated answers for the dealer counter flow in the static UI demo, so the scanner and ordering screens can be
 * shown end to end. Nothing is stored: every "redemption" is computed from the recorded sample data and forgotten.
 */
import { json, readOnly, recordedJson } from './store';

type Painter = { id: string; name: string; phone: string };
type Product = { id: string; sku: string; name: string; packSize: string; dealerPrice: number };

function demoPainter(id: unknown): Painter {
  const list = recordedJson<{ painters: Painter[] }>('/dealer/painters')?.painters ?? [];
  return list.find((p) => p.id === id) ?? list[0] ?? { id: String(id), name: 'Demo Painter', phone: '9000000000' };
}

type DemoScheme = { id: string; title: string; state: string; targetMetric: string; decision?: string; joined?: boolean; products?: { sku: string }[] };

/**
 * Running schemes the demo coupon (an L pack, see coupon()) counts toward, as the API's validate answers: active,
 * approved by the demo dealer, counting this product, and joined by the painter. Joins are only recorded for the demo
 * painter; for the others every approved scheme is treated as joined so the counter question can be shown.
 */
function runningSchemes(painterId: unknown, sku: string) {
  const dealer = recordedJson<{ pending: DemoScheme[]; decided: DemoScheme[] }>('/dealer/schemes');
  const mine = recordedJson<{ schemes: DemoScheme[] }>('/painter/schemes')?.schemes;
  const recordedPainter = recordedJson<{ painter: { id: string } }>('/painter/me')?.painter.id;
  return [...(dealer?.pending ?? []), ...(dealer?.decided ?? [])]
    .filter((s) => s.decision === 'approved' && s.state === 'active')
    .filter((s) => !s.products?.length || s.products.some((p) => p.sku === sku))
    .filter((s) => painterId !== recordedPainter || !mine || mine.some((m) => m.id === s.id && m.joined))
    .map((s) => ({ id: s.id, title: s.title }));
}

function coupon(code: unknown) {
  const text = String(code ?? '').trim().toUpperCase();
  const serial = /^ORN-[A-Z0-9-]+$/.test(text) ? text : `ORN-LUX20-DEMO-${String(Math.floor(Math.random() * 9000) + 1000)}`;
  return { serial, batchNumber: 'DEMO-BATCH', product: { name: 'Orion Royale Luxury Emulsion', sku: 'LUX20', packSize: '20 L' }, cash: 150, points: 300 };
}

export async function simulate(method: string, apiPath: string, req: Request): Promise<Response> {
  if (method !== 'POST') return readOnly();
  const body = await req.json().catch(() => ({} as Record<string, unknown>));

  if (apiPath === '/dealer/qr/validate') {
    const c = coupon(body.tokenOrSerial);
    // Typing a serial containing "USED" shows the rejection card.
    if (/USED/i.test(String(body.tokenOrSerial))) {
      return json({ valid: false, code: 'already_redeemed', message: 'This coupon has already been redeemed.',
        details: { redeemedAt: new Date(Date.now() - 86_400_000).toISOString(), redeemedByPainter: demoPainter(body.painterId).name } });
    }
    return json({ valid: true, serial: c.serial, batchNumber: c.batchNumber, product: c.product, cashToPay: c.cash, pointsToCredit: c.points,
      painter: demoPainter(body.painterId), runningSchemes: runningSchemes(body.painterId, c.product.sku) });
  }

  if (apiPath === '/dealer/qr/redeem') {
    const c = coupon(body.tokenOrSerial);
    const p = demoPainter(body.painterId);
    const dealer = recordedJson<{ dealer: { code: string; name: string; city: string } }>('/dealer/me')?.dealer;
    const points = (recordedJson<{ painters: (Painter & { rewardPoints?: number })[] }>('/dealer/painters')?.painters.find((x) => x.id === p.id)?.rewardPoints ?? 0) + c.points;
    const ym = new Date().toLocaleDateString('en-CA').slice(0, 7).replace('-', '');
    return json({ redeemed: true, receipt: {
      receiptNumber: crypto.randomUUID(), scannedAt: new Date().toISOString(), serial: c.serial, batchNumber: c.batchNumber, product: c.product,
      cashPaid: c.cash, pointsCredited: c.points, painter: { ...p, rewardPointsBalance: points },
      dealer: dealer ?? { code: 'DEMO', name: 'Demo Dealer', city: '' }, creditNoteNumber: `CN-${ym}-${dealer?.code ?? 'DEMO'}`, creditNoteMonth: ym,
      schemes: body.addToSchemes === false ? [] : runningSchemes(body.painterId, c.product.sku),
    } });
  }

  if (apiPath === '/dealer/orders/quote') {
    const cat = recordedJson<{ products: Product[]; creditAvailable: number }>('/dealer/catalog');
    const items = Array.isArray(body.items) ? (body.items as { productId: string; quantity: number }[]) : [];
    const subtotal = items.reduce((a, i) => a + (cat?.products.find((p) => p.id === i.productId)?.dealerPrice ?? 0) * i.quantity, 0);
    const taxGst = 0;
    const freight = 0;
    const grandTotal = Math.round(subtotal * 100) / 100;
    const creditAvailable = cat?.creditAvailable ?? 0;
    return json({ subtotal, taxGst, freight, grandTotal, creditLimit: creditAvailable, creditAvailable, withinCredit: grandTotal <= creditAvailable });
  }

  return readOnly();
}
