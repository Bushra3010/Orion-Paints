'use client';

import { useCallback, useEffect, useState } from 'react';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

/** Calls the Orion API through the same-origin BFF. Paths start after /api/v1, e.g. '/painter/me'. */
export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/bff/api${path}`, {
      method: init.method ?? 'GET',
      headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'offline', 'offline');
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (res.status === 401) {
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = '/login';
    throw new ApiError(401, 'unauthorized', 'Session expired');
  }
  if (!res.ok) {
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'error', e.message ?? 'Request failed', e.details);
  }
  return data as T;
}

/** Minimal data hook: loads on mount and whenever `path` changes; `reload()` refetches. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    api<T>(path)
      .then((d) => { if (live) { setData(d); setError(null); } })
      .catch((e: ApiError) => { if (live) setError(e); });
    return () => { live = false; };
  }, [path, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, error, reload, setData };
}

/** Life Store photos uploaded to Orion are served through the BFF; external https links are used as-is. */
export const imageSrc = (url: string | null | undefined) => (url ? (url.startsWith('/') ? `/bff/api${url}` : url) : null);

export function deviceId(): string {
  try {
    let id = localStorage.getItem('orion_device');
    if (!id) {
      id = `web-${crypto.randomUUID()}`;
      localStorage.setItem('orion_device', id);
    }
    return id;
  } catch {
    return 'web-unknown';
  }
}

export async function signOut() {
  await fetch('/bff/auth/logout', { method: 'POST' }).catch(() => undefined);
  // A full load so no in-memory data from this account survives sign-out.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.href = '/login';
}
