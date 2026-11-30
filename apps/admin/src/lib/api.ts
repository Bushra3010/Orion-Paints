'use client';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

/** Calls the Orion API through the same-origin BFF. Paths start after /api/v1, e.g. '/admin/products'. */
export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/bff/api${path}`, {
    method: init.method ?? 'GET',
    headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (res.status === 401) {
    const next = encodeURIComponent(window.location.pathname);
    // A full page load (not client navigation) so no stale in-memory data survives the expired session.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = `/login?next=${next}`;
    throw new ApiError(401, 'unauthorized', 'Session expired');
  }
  if (!res.ok) {
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'error', describe(e), e.details);
  }
  return data as T;
}

function describe(e: { message?: string; code?: string; details?: unknown }): string {
  if (e.code === 'validation_error' && Array.isArray(e.details) && e.details.length) {
    return e.details.map((d: { path?: string[]; message: string }) => `${d.path?.join('.') || 'field'}: ${d.message}`).join('; ');
  }
  return e.message ?? 'Request failed';
}

/** Multipart upload through the BFF (policy PDFs, product photos). */
export async function apiUpload<T = unknown>(path: string, form: FormData): Promise<T> {
  const res = await fetch(`/bff/api${path}`, { method: 'POST', body: form });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (res.status === 401) {
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    throw new ApiError(401, 'unauthorized', 'Session expired');
  }
  if (!res.ok) {
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'error', describe(e), e.details);
  }
  return data as T;
}
