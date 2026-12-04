import { NextRequest, NextResponse } from 'next/server';

export function middleware(request: NextRequest) {
  const host = request.headers.get('host')?.split(':')[0].toLowerCase();
  const response = NextResponse.next();

  // Auth and API responses must never be stored by an intermediary. The session
  // cookie is HttpOnly, but cache control is still important for shared devices
  // and reverse proxies.
  if (
    request.nextUrl.pathname.startsWith('/api/auth') ||
    request.nextUrl.pathname.startsWith('/sign-up-login') ||
    request.nextUrl.pathname.startsWith('/forgot-password') ||
    request.nextUrl.pathname.startsWith('/reset-password') ||
    request.nextUrl.pathname.startsWith('/verify-email') ||
    request.nextUrl.pathname.startsWith('/resend-verification')
  ) {
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
  }

  if (host === 'admin.tovapos.com.ng' && request.nextUrl.pathname === '/') {
    const rewritten = NextResponse.rewrite(new URL('/admin', request.url));
    response.headers.forEach((value, key) => rewritten.headers.set(key, value));
    return rewritten;
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|assets/).*)'],
};
