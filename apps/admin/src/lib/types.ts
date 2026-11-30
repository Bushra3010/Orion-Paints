export interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  packSize: string;
  unit: 'L' | 'Kg';
  packVolumeLitres: number;
  mrp: number;
  dealerPrice: number;
  defaultCashValue: number;
  defaultPointsValue: number;
  eligibleLoyalty: boolean;
  active: boolean;
  colorSwatch: string;
  description: string | null;
}

export interface Batch {
  id: string;
  batchNumber: string;
  productId: string;
  sku: string;
  productName: string;
  packSize: string;
  totalQrCount: number;
  redeemedCount: number;
  cashValuePerQr: number;
  pointsPerQr: number;
  totalCashLiability: number;
  totalPoints: string;
  mfgDate: string;
  expDate: string;
  region: string;
  campaign: string | null;
  prefix: string;
  status: 'active' | 'paused' | 'blocked';
  notes: string | null;
  createdAt: string;
}

export const REGIONS = ['All India', 'North', 'South', 'East', 'West', 'Central'];

export interface Dealer {
  id: string; code: string; name: string; contactPerson: string; phone: string; email: string | null;
  region: string; state: string; city: string; address: string | null; creditLimit: number; creditAvailable: number;
  status: 'active' | 'hold' | 'archived'; latitude: number | null; longitude: number | null; mappedPainters: number;
  consumption?: { litres: number; kg: number; turnover: number; packs: number };
  scanned?: { litres: number; kg: number; scans: number; cashPaid: number };
  productGapCount?: number;
  topProductGaps?: { sku: string; name: string; category: string }[];
}

export interface OrderLine { id: string; productId: string; sku: string; name: string; packSize: string; unit: string; packVolume: number; quantity: number; unitPrice: number; lineTotal: number; colorSwatch: string }
export interface FactoryOrder {
  id: string; orderNumber: string; dealerId: string; dealerName: string; dealerCode: string; dealerCity: string;
  subtotal: number; taxGst: number; freight: number; grandTotal: number; paymentTerms: string; deliveryAddress: string;
  status: 'submitted' | 'processing' | 'dispatched' | 'delivered' | 'cancelled'; dispatchDocket: string | null; carrier: string | null;
  cancelReason: string | null; createdAt: string; processingAt: string | null; dispatchedAt: string | null; deliveredAt: string | null;
  cancelledAt: string | null; repeatOf: string | null; lineCount: number; items?: OrderLine[];
}

export interface CnAction { action: string; label: string; blockedReason: string | null }
export interface CreditNote {
  id: string; cnNumber: string; dealerId: string; dealerName: string; dealerCode: string; region: string; city: string; state: string;
  dealerAddress: string | null; dealerPhone: string; month: string; totalScans: number; validScans: number; rejectedScans: number;
  totalCash: number; adjustments: number; adjustmentReason: string | null; approvedAmount: number; cnAmount: number; status: string;
  disputeReason: string | null; tallyVoucherRef: string | null; verifiedByName: string | null; verifiedAt: string | null;
  approvedByName: string | null; approvedAt: string | null; exportedAt: string | null; issuedAt: string | null;
  actions: CnAction[]; canAdjust: boolean;
}

export const DEALER_REGIONS = ['North', 'South', 'East', 'West', 'Central'];
