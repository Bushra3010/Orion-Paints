import { NextResponse, type NextRequest } from 'next/server';

/** Optimistic check only: pages without a session cookie go to /login. The API enforces real access. */
export function proxy(request: NextRequest) {
  if (!request.cookies.has('orion_rt')) {
    const url = new URL('/login', request.url);
    if (request.nextUrl.pathname !== '/') url.searchParams.set('next', request.nextUrl.pathname);
    return NextResponse.redirect(url);
  }
}

export const config = {
  matcher: ['/((?!login|bff|_next/static|_next/image|favicon.ico).*)'],
};
