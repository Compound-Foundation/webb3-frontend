import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { ReactNode } from 'react';

import RewardsStateContext from '@contexts/RewardsStateContext';
import { queryWhitelistedSupply } from '@helpers/institutionalWhitelistedSupply';
import { getHistoricalMarketSummaryEndpoint, getLatestMarketSummaryEndpoint } from '@helpers/urls';
import { useMarkets } from '@hooks/useMarkets';
import { useMarketsOverviewState } from '@pages/markets/hooks/useMarketsOverviewState';
import { StateType } from '@types';

import mockHistoricalMarketSummaryResponse from '../mocks/mockHistoricalMarketSummaryResponse.json';
import mockMarketListResponse from '../mocks/mockMarketListResponse.json';

jest.mock('@helpers/institutionalWhitelistedSupply', () => ({
  ...jest.requireActual('@helpers/institutionalWhitelistedSupply'),
  queryWhitelistedSupply: jest.fn(),
}));

const mockQueryWhitelistedSupply = queryWhitelistedSupply as jest.Mock;

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const INSTITUTIONAL_MARKET_COUNT = mockMarketListResponse.filter((entry) => entry.is_institutional).length;

const RESPONSES: Record<string, unknown> = {
  [getLatestMarketSummaryEndpoint()]: mockMarketListResponse,
  [getHistoricalMarketSummaryEndpoint()]: mockHistoricalMarketSummaryResponse,
};

let fetchSpy: jest.SpyInstance;
let queryClient: QueryClient;

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>
    <RewardsStateContext.Provider value={[StateType.Hydrated, []]}>{children}</RewardsStateContext.Provider>
  </QueryClientProvider>
);

const advance = (milliseconds: number) => act(() => jest.advanceTimersByTimeAsync(milliseconds));

const returnToTab = async () => {
  act(() => {
    window.dispatchEvent(new Event('visibilitychange'));
  });
  await advance(SECOND);
};

const fetchCount = (endpoint: string) => fetchSpy.mock.calls.filter(([url]) => url === endpoint).length;
const summaryFetches = () => fetchCount(getLatestMarketSummaryEndpoint());
const historyFetches = () => fetchCount(getHistoricalMarketSummaryEndpoint());
// One round reads every institutional market once
const whitelistReadRounds = () => mockQueryWhitelistedSupply.mock.calls.length / INSTITUTIONAL_MARKET_COUNT;

beforeEach(() => {
  jest.useFakeTimers();
  queryClient = new QueryClient();
  mockQueryWhitelistedSupply.mockReset();
  mockQueryWhitelistedSupply.mockResolvedValue({ whitelistedSupply: 1_000_000n, baseScale: 1_000_000n });
  fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const body = RESPONSES[String(url)];
    if (body === undefined) throw new Error(`Unexpected request to ${url}`);
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(body)) } as Response;
  });
});

afterEach(() => {
  queryClient.clear();
  fetchSpy.mockRestore();
  jest.useRealTimers();
});

describe('latest market summary', () => {
  test('is fetched once when a second consumer mounts after it arrives', async () => {
    const first = renderHook(() => useMarkets(), { wrapper });
    await advance(SECOND);
    expect(first.result.current[0]).toBe(StateType.Hydrated);

    const second = renderHook(() => useMarkets(), { wrapper });
    await advance(SECOND);

    expect(second.result.current[0]).toBe(StateType.Hydrated);
    expect(summaryFetches()).toBe(1);
  });

  test('is fetched again on focus only once it is a minute old', async () => {
    renderHook(() => useMarkets(), { wrapper });
    await advance(30 * SECOND);
    await returnToTab();
    expect(summaryFetches()).toBe(1);

    await advance(30 * SECOND);
    await returnToTab();
    expect(summaryFetches()).toBe(2);
  });
});

describe('markets overview', () => {
  test('a focus or a remount does not repeat successful history and whitelisted supply reads', async () => {
    const { result, unmount } = renderHook(() => useMarketsOverviewState(), { wrapper });
    await advance(2 * MINUTE);
    expect(result.current[0]).toBe(StateType.Hydrated);
    await returnToTab();
    unmount();
    renderHook(() => useMarketsOverviewState(), { wrapper });
    await advance(SECOND);

    expect(historyFetches()).toBe(1);
    expect(whitelistReadRounds()).toBe(1);
  });

  test('a focus retries a failed whitelisted supply read until it succeeds', async () => {
    mockQueryWhitelistedSupply.mockResolvedValue(undefined);
    renderHook(() => useMarketsOverviewState(), { wrapper });
    await advance(SECOND);
    expect(whitelistReadRounds()).toBe(1);

    mockQueryWhitelistedSupply.mockResolvedValue({ whitelistedSupply: 1_000_000n, baseScale: 1_000_000n });
    await returnToTab();
    expect(whitelistReadRounds()).toBe(2);

    await returnToTab();
    expect(whitelistReadRounds()).toBe(2);
    expect(historyFetches()).toBe(1);
  });

  test('every query still refetches on its 10-minute interval', async () => {
    renderHook(() => useMarketsOverviewState(), { wrapper });
    await advance(9 * MINUTE);
    expect([summaryFetches(), historyFetches(), whitelistReadRounds()]).toEqual([1, 1, 1]);

    await advance(2 * MINUTE);
    expect([summaryFetches(), historyFetches(), whitelistReadRounds()]).toEqual([2, 2, 2]);

    await advance(10 * MINUTE);
    expect([summaryFetches(), historyFetches(), whitelistReadRounds()]).toEqual([3, 3, 3]);
  });
});
