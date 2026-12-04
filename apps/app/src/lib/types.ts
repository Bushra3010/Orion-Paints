export interface Me {
  painter: {
    id: string; name: string; phone: string; kycStatus: 'verified' | 'pending' | 'rejected'; status: string; region: string; city: string;
    rewardPoints: number; lifetimeCashEarned: number; preferredLanguage: 'en' | 'hi'; address: string | null; pincode: string | null;
    nomineeName: string | null; nomineeRelation: string | null; nomineePhone: string | null;
    dealer: { id: string; name: string; code: string; city: string; phone: string; contactPerson: string } | null;
  };
  month: { scans: number; cashEarned: number; pointsEarned: number; litres: number; milestone: { previous: number; next: number | null; progress: number } };
  kawach: { state: string; daysLeft: number | null; expiryDate: string | null };
  recentTransactions: WalletTx[];
}

export interface WalletTx { id: string; type: string; pointsDelta: number; balanceAfter: number; description: string; createdAt: string }

export interface StoreItem {
  id: string; name: string; category: string; pointsPrice: number; stock: number; inStock: boolean; tag: string | null;
  imageUrl: string | null; description: string | null; specifications: { label: string; value: string }[]; rating: number | null;
}

export interface RewardOrder {
  id: string; orderNumber: string; status: string; totalPoints: number; shippingAddress: string; pincode: string | null;
  recipientName: string | null; carrier: string | null; trackingNumber: string | null; cancelReason: string | null;
  createdAt: string; processingAt: string | null; dispatchedAt: string | null; deliveredAt: string | null; cancelledAt: string | null;
  items: { productId: string; name: string; category: string; imageUrl: string | null; quantity: number; pointsPrice: number; lineTotal: number }[];
}

/** A family member on the Kawach GHI family floater (the painter is always covered and not listed). */
export interface KawachMember { name: string; relation: 'spouse' | 'son' | 'daughter'; dob: string }

export interface KawachPolicy {
  id: string; status: string; cardMemberId: string | null; policyNumber: string | null; coverageAmount: number; annualPointsCost: number;
  autoRenew: boolean; nominee: { name?: string; relation?: string; phone?: string } | null; hasDocument: boolean;
  members?: KawachMember[];
  requestDate: string; forwardedDate: string | null; issuedDate: string | null; expiryDate: string | null; cancelReason: string | null;
  renewalOf: string | null;
}

export interface KawachView {
  settings: { annualPointsCost: number; coverageAmount: number; helpline: string };
  state: 'not_enrolled' | 'pending_submission' | 'submitted_to_insurer' | 'active' | 'renewal_due' | 'warning' | 'expired';
  policy: KawachPolicy | null;
  application: KawachPolicy | null;
  lastCancelled: KawachPolicy | null;
  daysLeft: number | null;
  balance: number;
  shortfall: number;
  referencePackPoints: number | null;
  bucketsNeeded: number;
  canApply: boolean;
  blockers: { code: string; message: string }[];
  savedNominee: { name: string; relation: string; phone: string } | null;
  /** Members of the latest policy, to pre-fill the family floater form. */
  savedMembers?: KawachMember[];
  memberLimits?: { maxSpouses: number; maxChildren: number; maxChildAgeYears: number };
}

export const CATEGORY_ICON: Record<string, string> = {
  'Tools & Equipment': '🛠️', 'Home Appliances': '🏠', 'Kitchen & Dining': '🍽️', 'Safety Gear': '⛑️', 'Lifestyle & Electronics': '📱',
};

// ── Dealer account statement & coupon ledger ────────────────────────────────

export interface DealerBill { id: string; orderNumber: string; billDate: string; status: string; amount: number; paid: number; due: number; ageDays: number }

export type DealerLedgerType = 'order' | 'order_cancel' | 'order_revision' | 'payment' | 'credit_note' | 'adjustment';
export type DealerPaymentMode = 'cn' | 'rebate' | 'bank' | 'cd';

export interface DealerLedgerEntry {
  id: string; type: DealerLedgerType;
  /** Positive = the dealer owes more (bill), negative = a credit. */
  amount: number;
  referenceNo: string | null; description: string; createdAt: string; paymentMode: DealerPaymentMode | null; runningBalance: number;
  settledBills: { orderNumber: string; amount: number }[] | null;
}

export interface DealerPendingOrder {
  id: string; orderNumber: string; status: 'backorder' | 'submitted' | 'processing' | 'dispatched'; grandTotal: number; createdAt: string;
  backorderOf: string | null; backorderOfNumber: string | null; revisionNote: string | null; dispatchDocket: string | null; carrier: string | null;
  lineCount: number;
}

export interface DealerStatement {
  creditLimit: number; creditAvailable: number; outstanding: number;
  openBills: DealerBill[]; settledBills: DealerBill[]; totalDue: number; onAccount: number;
  thisMonth: { billed: number; paid: number; creditNotes: number };
  creditNotesAwaitingPosting: { n: number; amount: number };
  pendingOrders: DealerPendingOrder[];
  entries: DealerLedgerEntry[];
}

export interface DealerDailyCn { cnNumber: string; date: string; periodLabel: string; status: string; validScans: number; amount: number; posted: boolean }
