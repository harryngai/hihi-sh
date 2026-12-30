// ---
// name: example.ts
// description: Script example.ts for hihi-cfworker.
// version: "1.0.0"
// updated: "2026.12.30"
// ---
interface Env {
  MY_APP_KV: KVNamespace;
}

// Pages are served by this same worker, so the API is same-origin and sends no CORS headers.
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

export async function handleExampleAPI(request: Request, env: Env): Promise<Response> {
  try {
    if (request.method === 'GET') {
      // KV reads may briefly return a cached value after a write.
      const lastMessage = await env.MY_APP_KV.get('example_last_message') || '(none yet)';

      return json({
        message: 'Hello from the Worker!',
        lastMessage,
        timestamp: new Date().toISOString(),
      });
    }

    if (request.method === 'POST') {
      // Request bodies are untrusted: reject malformed JSON and oversized or non-string input.
      let body: { message?: unknown } | null;
      try {
        body = await request.json();
      } catch {
        return json({ error: 'Body must be JSON' }, 400);
      }
      const msg = body?.message;
      if (typeof msg !== 'string' || msg.length > 500) {
        return json({ error: 'message must be a string of at most 500 characters' }, 400);
      }
      await env.MY_APP_KV.put('example_last_message', msg || '(empty)');

      return json({
        received: msg || '(empty)',
        stored: true,
        timestamp: new Date().toISOString(),
      });
    }

    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, POST' } });
  } catch (error) {
    console.error('example API failed', error); // visible in `wrangler tail`; clients get a generic message
    return json({ error: 'Internal Server Error' }, 500);
  }
}
