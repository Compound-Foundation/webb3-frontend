// The harness's private configuration from the environment. None of it is a `VITE_*` variable, so none of it
// reaches the app's bundle unless the harness passes it on deliberately.

/** The production v3 API, which the app needs to load its markets. */
const DEFAULT_V3_API_URL = 'https://v3-api.compound.xyz';

/**
 * The v3 API: `BROWSER_TEST_V3_API_URL` when set, otherwise the production v3 API. An override must be a public,
 * credential-free HTTPS base URL, with no user, query or fragment, and no path segment that looks like a key. Its
 * displays are production data, not fork state.
 */
export function v3ApiUrl(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.BROWSER_TEST_V3_API_URL;
  if (value === undefined || value === '') return DEFAULT_V3_API_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('BROWSER_TEST_V3_API_URL is not a URL.');
  }
  const segments = url.pathname.split('/').filter(Boolean);
  if (
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    segments.some((segment) => segment.length >= 6 && !/^[A-Za-z]+(?:[-_.][A-Za-z]+)*$/.test(segment))
  ) {
    throw new Error(
      'BROWSER_TEST_V3_API_URL must be a public HTTPS base URL with no credentials, query, fragment or key-like path. ' +
        'Keep a credentialed API behind a proxy of your own.'
    );
  }
  return url.href.replace(/\/$/, '');
}

/** The v3 API paths the app reads (`src/helpers/urls.ts`). The browser may only GET or HEAD under these. */
export const V3_API_READ_PATHS = ['/market', '/governance', '/account', '/legacy'];

/** The read-only egress prefixes for a v3 API base URL. */
export const v3ApiReadPrefixes = (base: string) => V3_API_READ_PATHS.map((each) => `${base}${each}`);

/** The v3 API as the run's manifest and summary record it. */
export function v3Api(env: NodeJS.ProcessEnv = process.env): { url: string; label: string } {
  return { url: v3ApiUrl(env), label: 'production v3 API data, not fork state' };
}
