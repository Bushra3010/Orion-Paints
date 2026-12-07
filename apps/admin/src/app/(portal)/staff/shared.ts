export type Perms = Record<string, Record<string, boolean>>;

export interface StaffMember {
  id: string; name: string; email: string; department: string; roleName: string; region: string; approvalLimit: number;
  permissions: Perms; status: 'active' | 'disabled'; mfaEnabled: boolean; mfaEnrolled: boolean; mustChangePassword: boolean;
  lastLoginAt: string | null; createdAt: string; createdBy: string | null;
  /** Salesmen: districts covered and how many (non-archived) dealers are mapped to them. */
  districts: string[]; dealerCount: number;
}

export const SALESMAN_DEPARTMENT = 'Salesman';

export interface KnownDistrict { district: string; state: string | null; dealers: number; salesmanId: string | null; salesmanName: string | null }
export interface DistrictPreview {
  dealers: { id: string; code: string; name: string; city: string; district: string; status: string; salesmanOverride: boolean;
    salesmanId: string | null; salesmanName: string | null; willMap: boolean }[];
  conflicts: { district: string; salesmanId: string; salesmanName: string }[];
}

export interface Meta {
  departments: string[]; regions: string[]; modules: string[]; actions: string[];
  templates: Record<string, { roleName: string; approvalLimit: number; permissions: Perms }>;
}

export const MODULE_LABEL: Record<string, string> = {
  dealers: 'Dealers', painters: 'Painters', products: 'Products', qrBatches: 'QR batches', creditNotes: 'Credit notes', orders: 'Orders',
  lifeStore: 'Life Store', kawach: 'Kawach', fraud: 'Fraud center', analytics: 'Analytics', audit: 'Audit log', staff: 'Staff admin',
  schemes: 'Painter schemes',
};
