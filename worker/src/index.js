// vey99n-xp Worker entry: /api/* goes to the JSON API, everything else is the
// static XP tracker served from the repo root via the ASSETS binding.
import { handleApi } from './core.js';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/api/')) return handleApi(request, env, fetch);
    return env.ASSETS.fetch(request);
  },
};
