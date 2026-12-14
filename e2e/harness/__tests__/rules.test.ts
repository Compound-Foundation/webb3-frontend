/**
 * @jest-environment node
 */
// Small rules: the browser egress allowlist, the optional public v3 API URL, and the Comet raw-unit oracle.
import { BASE_INDEX_SCALE, presentValueOf, principalAfterSupply, principalAfterWithdraw } from '../contracts';
import { allows, isAllowed, withLaneHeader, withoutQuery } from '../egress';
import { LANE_HEADER } from '../laneHeader';
import { v3ApiReadPrefixes, v3ApiUrl } from '../settings';

describe('the fork lane header', () => {
  const lane = { origins: new Set(['https://127.0.0.1:6000', 'http://127.0.0.1:7000']), value: '2' };

  test("names the worker's lane on each request to a lane-routed origin, over any value the page sent", () => {
    expect(withLaneHeader({ accept: '*/*' }, 'https://127.0.0.1:6000/ethereum-mainnet', lane)).toEqual({
      accept: '*/*',
      [LANE_HEADER]: '2',
    });
    expect(
      withLaneHeader({ 'X-CF-Harness-Lane': '0', [LANE_HEADER]: '1' }, 'http://127.0.0.1:7000/screen', lane)
    ).toEqual({ [LANE_HEADER]: '2' });
  });

  test('leaves it off every other request, whatever the page sent', () => {
    expect(withLaneHeader({ 'X-CF-Harness-Lane': '0', accept: '*/*' }, 'http://127.0.0.1:5173/', lane)).toEqual({
      accept: '*/*',
    });
    expect(withLaneHeader({ [LANE_HEADER]: '1' }, 'not a url', lane)).toEqual({});
  });
});

describe('egress', () => {
  const allowed = new Set(['http://127.0.0.1:5173', 'https://127.0.0.1:6000', 'https://v3-api.example.com/v3']);

  test('allows exact origins only, and a path prefix where one is given', () => {
    expect(isAllowed('http://127.0.0.1:5173/src/main.tsx', allowed)).toBe(true);
    expect(isAllowed('https://127.0.0.1:6000/ethereum-mainnet', allowed)).toBe(true);
    expect(isAllowed('https://v3-api.example.com/v3/market', allowed)).toBe(true);
    expect(isAllowed('https://v3-api.example.com/admin', allowed)).toBe(false);
    expect(isAllowed('https://v3-api.example.com/v3admin', allowed)).toBe(false);
    expect(isAllowed('https://v3-api.example.com/v3', allowed)).toBe(true);
    expect(isAllowed('http://127.0.0.1:5174/', allowed)).toBe(false);
    expect(isAllowed('http://localhost:5173/', allowed)).toBe(false);
    expect(isAllowed('https://127.0.0.1:5173/', allowed)).toBe(false);
    expect(isAllowed('not a url', allowed)).toBe(false);
  });

  test('allows any method on an allowed origin, and only GET and HEAD under a read-only prefix', () => {
    const egress = {
      http: new Set(['http://127.0.0.1:5173']),
      readOnly: new Set(['https://api.example.com/v3/market']),
      webSocket: new Set<string>(),
    };
    expect(allows(egress, 'http://127.0.0.1:5173/x', 'POST')).toBe(true);
    expect(allows(egress, 'https://api.example.com/v3/market/summary', 'GET')).toBe(true);
    expect(allows(egress, 'https://api.example.com/v3/market/summary', 'HEAD')).toBe(true);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      expect(allows(egress, 'https://api.example.com/v3/market/summary', method)).toBe(false);
    }
    expect(allows(egress, 'https://api.example.com/v3/account/0x1/transaction_history', 'GET')).toBe(false);
  });

  test('records a blocked URL without its query or fragment', () => {
    expect(withoutQuery('https://rpc.example.com/v2/x?key=secret#frag')).toBe('https://rpc.example.com/v2/x');
    // A popup's URL can be any scheme: it is recorded by scheme, and never by a data URL's content.
    expect(withoutQuery('about:blank')).toBe('about:blank');
    expect(withoutQuery('blob:http://127.0.0.1:5173/3f2a')).toBe('blob:http://127.0.0.1:5173/…');
    expect(withoutQuery('data:text/html,<script>secret</script>')).toBe('data:…');
    expect(withoutQuery('javascript:alert(1)')).toBe('javascript:…');
  });
});

describe('the v3 API URL', () => {
  test('defaults to the production v3 API when BROWSER_TEST_V3_API_URL is unset or empty', () => {
    expect(v3ApiUrl({})).toBe('https://v3-api.compound.xyz');
    expect(v3ApiUrl({ BROWSER_TEST_V3_API_URL: '' })).toBe('https://v3-api.compound.xyz');
  });

  test('accepts a public, credential-free HTTPS base URL in place of the default, with its path', () => {
    expect(v3ApiUrl({ BROWSER_TEST_V3_API_URL: 'https://v3-api.compound.finance/' })).toBe(
      'https://v3-api.compound.finance'
    );
    expect(v3ApiUrl({ BROWSER_TEST_V3_API_URL: 'https://api.example.com/v3/' })).toBe('https://api.example.com/v3');
  });

  test('gives the browser read-only prefixes for the default URL', () => {
    expect(v3ApiReadPrefixes(v3ApiUrl({}))).toEqual([
      'https://v3-api.compound.xyz/market',
      'https://v3-api.compound.xyz/governance',
      'https://v3-api.compound.xyz/account',
      'https://v3-api.compound.xyz/legacy',
    ]);
  });

  test('refuses a value that is not a URL', () => {
    expect(() => v3ApiUrl({ BROWSER_TEST_V3_API_URL: 'v3-api.example.com' })).toThrow(
      'BROWSER_TEST_V3_API_URL is not a URL.'
    );
  });

  test.each([
    'http://v3-api.example.com',
    'https://user:pass@v3-api.example.com',
    'https://v3-api.example.com?apikey=abc',
    'https://v3-api.example.com/#x',
    'https://v3-api.example.com/k3y0123456789',
  ])('refuses %s', (url) => {
    expect(() => v3ApiUrl({ BROWSER_TEST_V3_API_URL: url })).toThrow('public HTTPS base URL');
  });
});

describe('the Comet raw-unit oracle', () => {
  // A counterexample to a fixed bound of +0 to +5 raw units: an index at which a supply of 100 USDC reads back as
  // 99.999999, and a withdrawal of 40 USDC then leaves 59.999998, with no interest.
  const index = 1_234_567_890_123_456n;

  test('follows Comet rounding down on supply and on withdrawal', () => {
    const supplied = principalAfterSupply(0n, 100_000_000n, index);
    expect(supplied).toBe((100_000_000n * BASE_INDEX_SCALE) / index);
    expect(presentValueOf(supplied, index)).toBe(99_999_999n);
    const left = principalAfterWithdraw(supplied, 40_000_000n, index);
    expect(presentValueOf(left, index)).toBe(59_999_998n);
  });

  test('refuses a withdrawal that would borrow', () => {
    expect(() => principalAfterWithdraw(1n, 100_000_000n, index)).toThrow('supply balance only');
  });
});
