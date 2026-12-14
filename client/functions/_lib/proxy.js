// Forwards a request from Cloudflare Pages to the backend ALB.
// The browser only talks HTTPS to Cloudflare; Cloudflare talks to the ALB.
// Set BACKEND_URL in Pages -> Settings -> Environment variables,
// e.g. http://nexora-alb-2142622278.us-east-1.elb.amazonaws.com
export async function proxy({ request, env }) {
  if (!env.BACKEND_URL) return new Response('BACKEND_URL is not configured', { status: 500 });
  const url = new URL(request.url);
  const target = env.BACKEND_URL.replace(/\/$/, '') + url.pathname + url.search;

  const headers = new Headers(request.headers);
  headers.delete('host');
  // Real user IP, so backend rate limiting counts users, not Cloudflare.
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) headers.set('x-forwarded-for', ip);
  headers.set('x-forwarded-proto', 'https');

  try {
    return await fetch(target, {
      method: request.method,
      headers,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
      redirect: 'manual',
    });
  } catch (err) {
    return new Response(JSON.stringify({ success: false, message: 'Backend unreachable' }), {
      status: 502, headers: { 'content-type': 'application/json' },
    });
  }
}
