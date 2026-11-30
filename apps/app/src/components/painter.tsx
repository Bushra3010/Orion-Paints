'use client';

import { createContext, use, type ReactNode } from 'react';
import { useApi } from '@/lib/api';
import type { Me } from '@/lib/types';

const Ctx = createContext<{ me: Me | null; reload: () => void } | null>(null);

/** The signed-in painter's profile and balances, shared by the top bar and every screen. */
export function PainterProvider({ children }: { children: ReactNode }) {
  const { data, reload } = useApi<Me>('/painter/me');
  return <Ctx value={{ me: data, reload }}>{children}</Ctx>;
}

export function usePainter() {
  const v = use(Ctx);
  if (!v) throw new Error('usePainter outside PainterProvider');
  return v;
}
