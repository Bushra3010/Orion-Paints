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
