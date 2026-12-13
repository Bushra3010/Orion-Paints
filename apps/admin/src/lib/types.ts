export interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  packSize: string;
  /** L, ML, Kg, GM, PCS, BOX or a custom unit. */
  unit: string;
  base?: string | null;
  familyId?: string;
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

/** An active salesman and the districts they cover (dealer form auto-fill, dealer filter). */
export interface SalesmanOption { id: string; name: string; status: string; districts: string[] }
/** Same normalisation as the API: districts match ignoring case and extra spaces. */
export const districtKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export interface Dealer {
  id: string; code: string; name: string; contactPerson: string; phone: string; email: string | null;
  region: string; state: string; city: string; address: string | null; creditLimit: number; creditDays?: number; creditAvailable: number;
  status: 'active' | 'hold' | 'archived'; latitude: number | null; longitude: number | null; mappedPainters: number;
  /** District decides the salesman (salesmanOverride = picked by hand on Add/Edit Dealer). */
  district: string | null; salesmanId: string | null; salesmanName: string | null; salesmanOverride: boolean;
  consumption?: { litres: number; kg: number; turnover: number; packs: number };
  scanned?: { litres: number; kg: number; scans: number; cashPaid: number };
  productGapCount?: number;
  topProductGaps?: { sku: string; name: string; category: string }[];
}

export interface OrderLine {
  id: string; productId: string; sku: string; name: string; base: string | null; packSize: string; unit: string; packVolume: number; quantity: number;
  unitPrice: number; lineTotal: number; colorSwatch: string;
  isAddition: boolean; addedByType: 'dealer' | 'salesman' | 'admin'; addedByName: string | null; addedAt: string; additionNote: string | null;
}
export interface OrderEvent { id: string; event: string; actorType: 'dealer' | 'salesman' | 'admin' | 'system'; actorName: string | null; details: Record<string, unknown> | null; createdAt: string }
export interface FactoryOrder {
  id: string; orderNumber: string; dealerId: string; dealerName: string; dealerCode: string; dealerCity: string;
  subtotal: number; taxGst: number; freight: number; grandTotal: number; paymentTerms: string; deliveryAddress: string;
  status: 'submitted' | 'processing' | 'dispatched' | 'delivered' | 'cancelled' | 'backorder'; dispatchDocket: string | null; carrier: string | null;
  cancelReason: string | null; createdAt: string; processingAt: string | null; dispatchedAt: string | null; deliveredAt: string | null;
  cancelledAt: string | null; repeatOf: string | null; lineCount: number; items?: OrderLine[];
  releasedAt?: string | null; revisionNote?: string | null; backorderOf?: string | null; backorderOfNumber?: string | null;
  backorders?: { id: string; orderNumber: string; status: string; grandTotal: number }[] | null;
  placedByType: 'dealer' | 'salesman' | 'admin'; placedByName: string | null; additionCount: number;
  deliveryConfirmedAt: string | null; deliveryConfirmedVia: 'otp' | 'signature' | 'hq' | null; deliveryConfirmedByType: 'dealer' | 'admin' | null;
  deliveryConfirmedByName: string | null; deliveryReceiverName: string | null; deliveryNote: string | null; deliverySignature?: string | null;
  events?: OrderEvent[];
}

// ── Phase 7: products with bases, ordering catalogue, tasks, reminders ─────────

export interface FamilyVariant {
  id: string; sku: string; base: string | null; packSize: string; unit: string; packVolume: number; mrp: number; dealerPrice: number;
  defaultCashValue: number; defaultPointsValue: number; eligibleLoyalty: boolean; active: boolean; used: boolean;
}
export interface ProductFamily {
  id: string; code: string; name: string; category: string; baseApplicable: boolean; bases: string[]; colorSwatch: string;
  description: string | null; active: boolean; variants: FamilyVariant[];
}
export interface CatalogFamily {
  id: string; code: string; name: string; category: string; baseApplicable: boolean; bases: string[]; colorSwatch: string; description: string | null;
  variants: { id: string; sku: string; base: string | null; packSize: string; unit: string; packVolume: number; mrp: number; dealerPrice: number }[];
}

export type TaskType = 'payment_collection' | 'dealer_meeting' | 'new_dealer' | 'payment_followup' | 'market_visit' | 'other';
export type TaskStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled';
export const TASK_TYPE_LABEL: Record<TaskType, string> = {
  payment_collection: 'Payment collection', dealer_meeting: 'Dealer meeting', new_dealer: 'New dealer appointment',
  payment_followup: 'Pending payment follow-up', market_visit: 'Market visit', other: 'Other',
};
export interface SalesTask {
  id: string; taskType: TaskType; title: string; assignedTo: string; assigneeName: string; dealerId: string | null; dealerName: string | null;
  dealerCode: string | null; dealerCity: string | null; area: string | null; dueDate: string | null; instructions: string | null; status: TaskStatus;
  source: 'manual' | 'reminder'; createdAt: string; updatedAt: string; completedAt: string | null; createdByName: string | null; overdue: boolean;
  updateCount: number; lastUpdate: { note: string; status: string; authorName: string; createdAt: string } | null;
  updates?: { id: string; status: string; note: string; authorName: string | null; createdAt: string }[];
}
export interface StaffNotification { id: string; kind: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string }

export interface CnAction { action: string; label: string; blockedReason: string | null }
export interface CreditNote {
  id: string; cnNumber: string; dealerId: string; dealerName: string; dealerCode: string; region: string; city: string; state: string;
  dealerAddress: string | null; dealerPhone: string; month: string; totalScans: number; validScans: number; rejectedScans: number;
  totalCash: number; adjustments: number; adjustmentReason: string | null; approvedAmount: number; cnAmount: number; status: string;
  disputeReason: string | null; tallyVoucherRef: string | null; verifiedByName: string | null; verifiedAt: string | null;
  approvedByName: string | null; approvedAt: string | null; exportedAt: string | null; issuedAt: string | null;
  actions: CnAction[]; canAdjust: boolean;
  /** Daily CN date (YYYY-MM-DD); legacy monthly CNs carry the month's first day. */
  date?: string; periodKind?: 'day' | 'month'; periodLabel?: string; periodOpen?: boolean;
  /** When the CN was posted on the dealer's party ledger (null = not yet). */
  postedAt?: string | null; autoPosted?: boolean;
}

export type CnPostingMode = 'approval' | 'auto';
export interface CnSettings { postingMode: CnPostingMode; updatedAt: string; updatedBy: string | null }
export interface CnBulkResult { done: number; failed: { id: string; reason: string }[] }

export const DEALER_REGIONS = ['North', 'South', 'East', 'West', 'Central'];

// ── Phase 3 ──────────────────────────────────────────────────────────────────

export const LIFE_STORE_CATEGORIES = ['Tools & Equipment', 'Home Appliances', 'Kitchen & Dining', 'Safety Gear', 'Lifestyle & Electronics'] as const;

export interface LifeStoreItem {
  id: string; name: string; category: string; pointsPrice: number; stock: number; tag: string | null; imageUrl: string | null;
  description: string | null; specifications: { label: string; value: string }[]; rating: number | null; active: boolean;
  archivedAt: string | null; createdAt: string; updatedAt: string; unitsRedeemed?: number;
}

export interface RewardOrder {
  id: string; orderNumber: string; status: string; totalPoints: number; shippingAddress: string; pincode: string | null;
  recipientName: string | null; recipientPhone: string | null; carrier: string | null; trackingNumber: string | null; cancelReason: string | null;
  createdAt: string; processingAt: string | null; dispatchedAt: string | null; deliveredAt: string | null; cancelledAt: string | null;
  painterId: string; painterName: string; painterPhone: string; painterCity: string;
  items: { productId: string; name: string; category: string; imageUrl: string | null; quantity: number; pointsPrice: number; lineTotal: number }[];
}

/** Suraksha Kawach: cashless medical cover for the registered painter only (no family members). */
export interface KawachPolicy {
  id: string; status: string; effectiveStatus: string; cardMemberId: string | null; policyNumber: string | null; coverageAmount: number;
  annualPointsCost: number; autoRenew: boolean; nominee: { name?: string; relation?: string; phone?: string } | null;
  documentName: string | null; documentSize: number | null; hasDocument: boolean; requestDate: string; forwardedDate: string | null;
  issuedDate: string | null; expiryDate: string | null; cancelledAt: string | null; cancelReason: string | null; renewalOf: string | null;
  forwardedBy: string | null; issuedBy: string | null; cancelledBy: string | null;
  painterId: string; painterName: string; painterPhone: string; painterCity: string; painterRegion: string; kycStatus: string;
  kycDocType: string | null; painterStatus: string; painterPoints: number; dealerName: string | null; dealerCode: string | null;
}

export interface KawachSettings { annualPointsCost: number; coverageAmount: number; helpline: string; updatedAt: string; updatedBy: string | null }

export interface Painter {
  id: string; name: string; phone: string; kycStatus: string; kycDocType: string | null; kycDocNumber: string | null;
  kycRejectionReason: string | null; kycVerifiedAt: string | null; kycVerifiedBy: string | null; status: string; region: string; city: string;
  address: string | null; pincode: string | null; rewardPoints: number; lifetimeCashEarned: number; preferredLanguage: string;
  nomineeName: string | null; nomineeRelation: string | null; nomineePhone: string | null; createdAt: string;
  dealerId: string | null; dealerName: string | null; dealerCode: string | null; dealerCity: string | null;
  monthlyLitres: number; monthlyScans: number; monthlyCash: number; lastScanAt: string | null;
  kawachStatus: string | null; kawachExpiry: string | null;
  kycDocUploaded?: boolean; kycDocUploadedAt?: string | null;
}

/** Life Store images uploaded through the API are served via the BFF; external https URLs are used as-is. */
export const imageSrc = (url: string | null | undefined) => (url ? (url.startsWith('/') ? `/bff/api${url}` : url) : null);

export const CATEGORY_ICON: Record<string, string> = {
  'Tools & Equipment': '🛠️', 'Home Appliances': '🏠', 'Kitchen & Dining': '🍽️', 'Safety Gear': '⛑️', 'Lifestyle & Electronics': '📱',
};
