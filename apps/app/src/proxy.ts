import { NextResponse, type NextRequest } from 'next/server';

/** Optimistic check only: screens without a session cookie go to /login. The API enforces real access. */
export function proxy(request: NextRequest) {
  if (!request.cookies.has('orion_m_rt')) {
    return NextResponse.redirect(new URL('/login', request.url));
  }
}

export const config = {
  matcher: ['/((?!login|bff|manifest.webmanifest|icon.svg|_next/static|_next/image|favicon.ico).*)'],
};
