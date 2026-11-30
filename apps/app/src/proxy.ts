import { NextResponse, type NextRequest } from 'next/server';

/**
 * Optimistic routing only (the API enforces real access): no session → /login; a dealer session lives under
 * /dealer and a painter session everywhere else, so one app serves both roles (PRD §9.3).
 */
export function proxy(request: NextRequest) {
  if (!request.cookies.has('orion_m_rt')) {
    return NextResponse.redirect(new URL('/login', request.url));
  }
  const role = request.cookies.get('orion_m_role')?.value;
  const inDealer = request.nextUrl.pathname === '/dealer' || request.nextUrl.pathname.startsWith('/dealer/');
  if (role === 'dealer' && !inDealer) return NextResponse.redirect(new URL('/dealer', request.url));
  if (role !== 'dealer' && inDealer) return NextResponse.redirect(new URL('/', request.url));
}

export const config = {
  matcher: ['/((?!login|bff|manifest.webmanifest|icon.svg|icons|sw.js|offline|\\.well-known|_next/static|_next/image|favicon.ico).*)'],
};
