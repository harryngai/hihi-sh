// ---
// name: index.ts
// description: Script index.ts for hihi-cfworker.
// version: "1.0.0"
// updated: "2026.12.30"
// ---
import { handleExampleAPI } from './apps/example';

interface Env {
  ASSETS: Fetcher;
  MY_APP_KV: KVNamespace;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    // API routes
    if (path.startsWith('/api/')) {

      // Example API (KV demo)
      if (path === '/api/example') {
        return handleExampleAPI(request, env);
      }

      return new Response('Not Found', { status: 404 });
    }

    // Static assets (everything in public/)
    return env.ASSETS.fetch(request);
  },
};
