import { readFileSync } from 'fs';
import { join } from 'path';

import { getLatestMarketSummaryEndpoint } from '@helpers/urls';

const ROOT = join(__dirname, '..', '..');

// Every HTML entry of the build
const entries = [
  ...readFileSync(join(ROOT, 'vite.config.js'), 'utf8').matchAll(/resolve\(__dirname, '([^']+\.html)'\)/g),
].map((match) => match[1]);

// The preload links of an entry, with the API host that jest.config.js gives the app in place of Vite's placeholder
const preloads = (entry: string) => {
  const html = readFileSync(join(ROOT, entry), 'utf8').replaceAll('%VITE_V3_API_HOST%', 'http://localhost');
  const links = new DOMParser().parseFromString(html, 'text/html').head.querySelectorAll('link[rel="preload"]');

  return [...links].map((link) => ({
    as: link.getAttribute('as'),
    crossorigin: link.getAttribute('crossorigin'),
    href: link.getAttribute('href'),
  }));
};

describe('the market summary preload', () => {
  test('covers all nine HTML entries', () => {
    expect(entries).toHaveLength(9);
    expect(entries).toContain('redirect/index.html');
  });

  test.each(entries.filter((entry) => entry !== 'redirect/index.html'))(
    '%s preloads the URL the app fetches, as an anonymous CORS fetch',
    (entry) => {
      expect(preloads(entry)).toEqual([
        { as: 'fetch', crossorigin: 'anonymous', href: getLatestMarketSummaryEndpoint() },
      ]);
    }
  );

  test('the redirect page, which does not use the summary, preloads nothing', () => {
    expect(preloads('redirect/index.html')).toEqual([]);
  });
});
