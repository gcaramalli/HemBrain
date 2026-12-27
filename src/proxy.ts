import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/config";

// Refreshes the Supabase session cookie on every request and sends
// signed-out visitors to the public /welcome page (from "/") or to /login
// (anywhere else). API routes handle their own auth.
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    SUPABASE_URL,
    SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  // Verified locally against the project's signing keys when it can (no trip to Supabase Auth on every tap).
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims;

  const path = request.nextUrl.pathname;
  const isPublic = path.startsWith("/login") || path.startsWith("/signup") || path.startsWith("/auth") || path.startsWith("/welcome") || path.startsWith("/unsubscribe");

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    // A link into the app opens where it leads once signed in.
    url.search = path === "/" ? url.search : `?next=${encodeURIComponent(path + url.search)}`;
    url.pathname = path === "/" ? "/welcome" : "/login";
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: ["/((?!api/|\\.well-known/|_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|icon.*|apple-icon.*|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
