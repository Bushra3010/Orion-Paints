'use client';

import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';

export type Module = 'dealers' | 'painters' | 'products' | 'qrBatches' | 'creditNotes' | 'orders' | 'lifeStore' | 'kawach'
  | 'fraud' | 'analytics' | 'audit' | 'staff' | 'schemes' | 'tasks';
export type Action = 'view' | 'edit' | 'approve' | 'export';
export interface StaffUser {
  id: string;
  name: string;
  email: string;
  department: string;
  role_name: string;
  region: string;
  approval_limit: number;
  permissions: Partial<Record<Module, Partial<Record<Action, boolean>>>>;
  must_change_password?: boolean;
  /** Field salesman: the API limits every dealer-linked list to their mapped dealers. */
  is_salesman?: boolean;
}

const Ctx = createContext<StaffUser | null>(null);

/**
 * Loads the signed-in staff profile. Pages render immediately and load their own data in parallel;
 * permission-gated controls appear once the profile arrives (null = still loading).
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<StaffUser | null>(null);
  useEffect(() => {
    api<{ user: StaffUser }>('/admin/me').then((r) => setUser(r.user)).catch(() => undefined);
  }, []);
  return <Ctx value={user}>{children}</Ctx>;
}

export function useStaff(): StaffUser | null {
  return use(Ctx);
}

/** UI-level permission check. The API enforces the same rule on every request. */
export function useCan() {
  const u = useStaff();
  return (module: Module, action: Action) => Boolean(u?.permissions?.[module]?.[action]);
}
