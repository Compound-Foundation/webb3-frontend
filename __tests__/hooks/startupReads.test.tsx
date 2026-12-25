import { JsonRpcProvider } from '@ethersproject/providers';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { BigNumber } from 'ethers';
import { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';

import { Web3 } from '@contexts/Web3Context';
import { withCometStateSource } from '@helpers/cometStateSource';
import { CONNECTOR_LOCALSTORAGE_KEY } from '@helpers/constants';
import { useCometState } from '@hooks/useCometState';
import { LATEST_MARKET_SUMMARY_QUERY_KEY } from '@hooks/useMarkets';
import { useRewardsState } from '@hooks/useRewardsState';
import { queryCometData, useSelectedMarketState } from '@hooks/useSelectedMarket';
import { StateType, Transaction } from '@types';

import { mockMarket } from '../mocks/mockMarket';
import { MOCK_MARKET_LIST } from '../mocks/mockMarkets';
import { mockWeb3, mockWeb3NoWallet } from '../mocks/mockWeb3';

// uuid ships ESM only, which Jest does not load here.
jest.mock('uuid', () => ({ v4: () => 'transaction' }));

const mockSleuthFetch = jest.fn();
jest.mock('@helpers/sleuth/sleuth', () => {
  const Sleuth = jest.fn().mockImplementation(() => ({ fetch: (...args: unknown[]) => mockSleuthFetch(...args) }));
  // The query is named by its function: 'query' without an account, or 'queryWithAccount'.
  return {
    Sleuth: Object.assign(Sleuth, {
      querySol: jest.fn((_source: unknown, options?: { queryFunctionName: string }) => options?.queryFunctionName),
    }),
  };
});
jest.mock('@helpers/institutionalWhitelistedSupply', () => ({
  ...jest.requireActual('@helpers/institutionalWhitelistedSupply'),
  queryWhitelistedSupply: async () => undefined,
}));

const ACCOUNT = '0x00000000000000000000000000000000000000a1';
const OTHER_ACCOUNT = '0x00000000000000000000000000000000000000b2';
const NONE: Transaction[] = [];
// Each test has its own RPC URL, so that it does not join a query an earlier test left in flight.
let provider: JsonRpcProvider;
let testCount = 0;
const web3For = (account: string | undefined, status: Web3['write']['status']): Web3 => {
  const base = account ? mockWeb3 : mockWeb3NoWallet;
  return {
    ...base,
    read: { ...base.read, account, provider },
    write: { ...base.write, account, status },
  };
};
const noWallet = () => web3For(undefined, 'disconnected');

const ZERO = BigNumber.from(0);
const RATE_MODEL = {
  kink: ZERO,
  perSecondInterestRateBase: ZERO,
  perSecondInterestRateSlopeLow: ZERO,
  perSecondInterestRateSlopeHigh: ZERO,
};
const COMET_RESPONSE = {
  totalSupply: ZERO,
  totalBorrow: ZERO,
  nativeAssetInDollars: ZERO,
  utilization: ZERO,
  factorScale: BigNumber.from(10).pow(18),
  borrowRateModel: RATE_MODEL,
  supplyRateModel: RATE_MODEL,
  baseMinForRewards: ZERO,
  baseTrackingBorrowSpeed: ZERO,
  baseTrackingSupplySpeed: ZERO,
  trackingIndexScale: BigNumber.from(1),
  collateralAssets: [],
  bulkerAllowance: ZERO,
  baseAsset: {
    baseAsset: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    symbol: 'USDC',
    name: 'USD Coin',
    decimals: BigNumber.from(6),
    minBorrow: ZERO,
    priceFeed: '0x0000000000000000000000000000000000000001',
    balanceOfComet: ZERO,
    price: BigNumber.from(100_000_000),
    allowance: ZERO,
    balance: ZERO,
    bulkerAllowance: ZERO,
    walletBalance: ZERO,
  },
};

const originalFetch = globalThis.fetch;
const originalParent = window.parent;
const mockFetch = jest.fn();
const never = () => new Promise(() => undefined);
const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const sleuthQueries = () => mockSleuthFetch.mock.calls.map(([query]) => query);
const rewardUrls = () => mockFetch.mock.calls.map(([url]) => String(url));

beforeEach(() => {
  jest.useFakeTimers();
  provider = { connection: { url: `http://localhost/${testCount++}` } } as unknown as JsonRpcProvider;
  mockSleuthFetch.mockReset().mockResolvedValue(COMET_RESPONSE);
  mockFetch.mockReset().mockResolvedValue({ json: async () => [] });
  globalThis.fetch = mockFetch;
  window.localStorage.clear();
});
afterEach(() => {
  jest.useRealTimers();
  globalThis.fetch = originalFetch;
  Object.defineProperty(window, 'parent', { configurable: true, value: originalParent });
  window.history.replaceState(null, '', '/');
});

/** Runs the startup reads as App does, with the market list already loaded. */
async function renderStartup(web3: Web3) {
  const queryClient = new QueryClient();
  queryClient.setQueryDefaults(LATEST_MARKET_SUMMARY_QUERY_KEY, { enabled: false });
  queryClient.setQueryData(LATEST_MARKET_SUMMARY_QUERY_KEY, MOCK_MARKET_LIST);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={['/?market=usdc-mainnet']}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </MemoryRouter>
  );
  const view = renderHook(
    (props: { web3: Web3 }) => {
      const rewards = useRewardsState(props.web3, NONE);
      const { selectedMarket } = useSelectedMarketState(props.web3);
      return { rewards, comet: useCometState(props.web3, selectedMarket, NONE, rewards) };
    },
    { wrapper, initialProps: { web3 } }
  );
  await advance(0);
  return view;
}

const frameThePage = () => Object.defineProperty(window, 'parent', { configurable: true, value: {} });

describe('startup without a wallet', () => {
  it('reads the market and the rewards at once', async () => {
    const { result } = await renderStartup(noWallet());
    expect(rewardUrls()).toHaveLength(1);
    expect(result.current.rewards[0]).toBe(StateType.NoWallet);
    expect(result.current.comet[0]).toBe(StateType.NoWallet);
  });

  it('makes one query for the selected market and its state', async () => {
    mockSleuthFetch.mockImplementation(never);
    mockFetch.mockImplementation(never);
    await renderStartup(noWallet());
    await advance(900);
    expect(sleuthQueries()).toEqual(['query']);
  });
});

describe('startup while an account can still arrive', () => {
  it.each<[string, () => void, Web3['write']['status']]>([
    [
      'a stored connector',
      () => window.localStorage.setItem(CONNECTOR_LOCALSTORAGE_KEY, 'io.metamask'),
      'disconnected',
    ],
    ['?account=', () => window.history.replaceState(null, '', `/?account=${ACCOUNT}`), 'disconnected'],
    ['a framed page', frameThePage, 'disconnected'],
    ['a connected wallet that is still screened', () => undefined, 'connected'],
  ])('waits for it with %s, and makes no read without the account', async (_name, arrange, status) => {
    arrange();
    const { result, rerender } = await renderStartup(web3For(undefined, status));
    await advance(400);
    // The selected market is read without an account in every case.
    expect(sleuthQueries()).toEqual(['query']);
    expect(rewardUrls()).toEqual([]);

    rerender({ web3: web3For(ACCOUNT, 'connected') });
    await advance(2_000);
    expect(sleuthQueries().filter((query) => query === 'query')).toHaveLength(1);
    expect(rewardUrls()).toEqual([expect.stringContaining(ACCOUNT)]);
    expect(result.current.comet[0]).toBe(StateType.Hydrated);
  });

  it('reads without an account after the delays if none arrives', async () => {
    frameThePage();
    const { result } = await renderStartup(noWallet());
    await advance(499);
    expect(result.current.comet[0]).toBe(StateType.Loading);
    await advance(1);
    expect(result.current.comet[0]).toBe(StateType.NoWallet);
    await advance(499);
    expect(rewardUrls()).toHaveLength(0);
    await advance(1);
    expect(rewardUrls()).toHaveLength(1);
  });
});

describe('reads for a known account', () => {
  it('fetches the rewards at once, on load and after a switch', async () => {
    window.localStorage.setItem(CONNECTOR_LOCALSTORAGE_KEY, 'io.metamask');
    const { rerender } = await renderStartup(web3For(ACCOUNT, 'connected'));
    expect(rewardUrls()).toEqual([expect.stringContaining(ACCOUNT)]);
    rerender({ web3: web3For(OTHER_ACCOUNT, 'connected') });
    await advance(0);
    expect(rewardUrls()).toHaveLength(2);
    expect(rewardUrls()[1]).toContain(OTHER_ACCOUNT);
  });

  it('drops the reads without an account when an unexpected account arrives first', async () => {
    const answers: { query: string; answer: (response: unknown) => void }[] = [];
    mockSleuthFetch.mockImplementation((query: string) => new Promise((answer) => answers.push({ query, answer })));
    const answerRewards: ((response: unknown) => void)[] = [];
    mockFetch.mockImplementation(() => new Promise((answer) => answerRewards.push(answer)));
    const { result, rerender } = await renderStartup(noWallet());
    rerender({ web3: web3For(ACCOUNT, 'connected') });
    await advance(0);
    expect(answerRewards).toHaveLength(2);

    await act(async () => {
      answers.filter(({ query }) => query === 'query').forEach(({ answer }) => answer(COMET_RESPONSE));
      answerRewards[0]({ json: async () => [] });
    });
    expect(result.current.comet[0]).toBe(StateType.Loading);
    expect(result.current.rewards[0]).toBe(StateType.Loading);

    await act(async () => {
      answers.filter(({ query }) => query === 'queryWithAccount').forEach(({ answer }) => answer(COMET_RESPONSE));
    });
    expect(result.current.comet[0]).toBe(StateType.Hydrated);
    expect(withCometStateSource(result.current.comet)).toMatchObject({ account: ACCOUNT });
  });
});

describe('queryCometData', () => {
  const URL = 'http://localhost/shared';
  const MARKET = mockMarket();

  it('shares a query only between calls for the same RPC URL, Comet and price feed', () => {
    mockSleuthFetch.mockImplementation(never);
    queryCometData({ url: URL }, MARKET);
    queryCometData(URL, MARKET);
    expect(mockSleuthFetch).toHaveBeenCalledTimes(1);

    queryCometData(`${URL}/other`, MARKET);
    queryCometData(URL, mockMarket({ marketAddress: OTHER_ACCOUNT }));
    const { chainInformation } = MARKET;
    const extraPriceFeeds = { ...chainInformation.extraPriceFeeds, nativeTokenToUsd: OTHER_ACCOUNT };
    queryCometData(URL, mockMarket({ chainInformation: { ...chainInformation, extraPriceFeeds } }));
    expect(mockSleuthFetch).toHaveBeenCalledTimes(4);
  });

  it('does not reuse a finished query', async () => {
    await queryCometData(`${URL}/finished`, MARKET);
    await queryCometData(`${URL}/finished`, MARKET);
    expect(mockSleuthFetch).toHaveBeenCalledTimes(2);
  });

  it('does not reuse a failed query, even for a retry made as soon as it fails', async () => {
    mockSleuthFetch.mockRejectedValueOnce(new Error('offline'));
    const read = () => queryCometData(`${URL}/failed`, MARKET);
    const [first, second] = [read().catch(read), read().catch(() => 'failed')];
    await expect(second).resolves.toBe('failed');
    await expect(first).resolves.toBe(COMET_RESPONSE);
    expect(mockSleuthFetch).toHaveBeenCalledTimes(2);
  });

  it('does not join a query that has been in flight for long', async () => {
    mockSleuthFetch.mockImplementation(never);
    queryCometData(`${URL}/old`, MARKET);
    await advance(1_000);
    queryCometData(`${URL}/old`, MARKET);
    expect(mockSleuthFetch).toHaveBeenCalledTimes(2);
  });
});
