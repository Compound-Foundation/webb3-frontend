import { JsonRpcProvider } from '@ethersproject/providers';
import { act, renderHook } from '@testing-library/react';
import { BigNumber } from 'ethers';

import { WRAPPED_MARKET_REGISTRY } from '@constants/wrappedMarkets';
import { Web3 } from '@contexts/Web3Context';
import { withCometStateSource } from '@helpers/cometStateSource';
import { LendingRoute } from '@helpers/lendingRoute';
import { REFRESH_INTERVAL, REWARDS_API_REFRESH_INTERVAL } from '@helpers/numbers';
import { WrappedPosition } from '@helpers/wrappedPositions';
import { useCometState } from '@hooks/useCometState';
import { useRewardsState } from '@hooks/useRewardsState';
import { useWrappedPosition } from '@hooks/useWrappedPosition';
import { MarketData, MarketDataState, RewardsState, StateType, Transaction, TransactionState } from '@types';

import { mockMarket } from '../mocks/mockMarket';
import { mockWeb3 } from '../mocks/mockWeb3';
import { setTabVisibility } from '../mocks/tabVisibility';

// uuid ships ESM only, which Jest does not load here.
jest.mock('uuid', () => ({ v4: () => 'transaction' }));

const mockSleuthFetch = jest.fn();
jest.mock('@helpers/sleuth/sleuth', () => {
  const Sleuth = jest.fn().mockImplementation(() => ({ fetch: (...args: unknown[]) => mockSleuthFetch(...args) }));
  return { Sleuth: Object.assign(Sleuth, { querySol: jest.fn(() => 'query') }) };
});
jest.mock('@helpers/institutionalWhitelistedSupply', () => ({
  ...jest.requireActual('@helpers/institutionalWhitelistedSupply'),
  queryWhitelistedSupply: async () => undefined,
}));
const mockMarketsState = ['hydrated', { markets: [] }];
jest.mock('@hooks/useMarkets', () => ({
  ...jest.requireActual('@hooks/useMarkets'),
  useMarkets: () => mockMarketsState,
}));

const ACCOUNT = '0x00000000000000000000000000000000000000a1';
const OTHER_ACCOUNT = '0x00000000000000000000000000000000000000b2';
const MARKET_A: MarketData = mockMarket({ marketAddress: '0x00000000000000000000000000000000000000aa' });
const MARKET_B: MarketData = mockMarket({ marketAddress: '0x00000000000000000000000000000000000000bb' });
const HYDRATED_A: MarketDataState = [StateType.Hydrated, MARKET_A];
const HYDRATED_B: MarketDataState = [StateType.Hydrated, MARKET_B];
const REWARDS: RewardsState = [StateType.Loading];
const NONE: Transaction[] = [];
const PENDING: Transaction[] = [
  {
    id: 'pending',
    key: MARKET_A.marketAddress,
    networkId: 1,
    networkName: 'homestead',
    description: 'Supply',
    nonce: 1,
    state: TransactionState.Pending,
    hash: `0x${'ab'.repeat(32)}`,
  } as Transaction,
];

const PROVIDER = { connection: { url: 'http://localhost' } } as unknown as JsonRpcProvider;
const web3For = (account: string): Web3 => ({
  ...mockWeb3,
  read: { ...mockWeb3.read, account, chainId: MARKET_A.chainInformation.chainId, provider: PROVIDER },
  write: { ...mockWeb3.write, account },
});
const WEB3 = web3For(ACCOUNT);
const OTHER_WEB3 = web3For(OTHER_ACCOUNT);

const ZERO = BigNumber.from(0);
const RATE_MODEL = {
  kink: ZERO,
  perSecondInterestRateBase: ZERO,
  perSecondInterestRateSlopeLow: ZERO,
  perSecondInterestRateSlopeHigh: ZERO,
};
const cometResponse = (balance: number) => ({
  totalSupply: ZERO,
  totalBorrow: ZERO,
  nativeAssetInDollars: ZERO,
  utilization: ZERO,
  factorScale: BigNumber.from(10).pow(18),
  borrowRateModel: RATE_MODEL,
  supplyRateModel: RATE_MODEL,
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
    balance: BigNumber.from(balance),
    bulkerAllowance: ZERO,
    walletBalance: ZERO,
  },
});

const MINUTE = 60_000;
const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const show = () => act(async () => setTabVisibility('visible'));
const hide = () => act(async () => setTabVisibility('hidden'));

beforeEach(() => {
  jest.useFakeTimers();
  mockSleuthFetch.mockReset();
  mockSleuthFetch.mockResolvedValue(cometResponse(1));
});
afterEach(() => {
  setTabVisibility('visible');
  jest.useRealTimers();
});

describe('useCometState in a hidden tab', () => {
  type Props = { web3: Web3; market: MarketDataState; transactions: Transaction[] };
  const START: Props = { web3: WEB3, market: HYDRATED_A, transactions: NONE };

  async function renderComet(initialProps = START) {
    const view = renderHook((props: Props) => useCometState(props.web3, props.market, props.transactions, REWARDS), {
      initialProps,
    });
    await advance(0);
    const balance = () => {
      const [type, state] = view.result.current;
      return type === StateType.Hydrated ? state.baseAsset.balance : type;
    };
    return { ...view, balance };
  }

  it('does not read while hidden', async () => {
    await renderComet();
    await hide();
    await advance(20 * MINUTE);
    expect(mockSleuthFetch).toHaveBeenCalledTimes(1);
  });

  it('loads in a tab opened in the background', async () => {
    await hide();
    const { balance } = await renderComet();
    expect(mockSleuthFetch).toHaveBeenCalledTimes(1);
    expect(balance()).toBe(1n);
  });

  it('keeps a recent state on return while it reads again', async () => {
    const { balance } = await renderComet();
    await hide();
    await advance(4 * MINUTE);
    mockSleuthFetch.mockReturnValue(new Promise(() => undefined));
    await show();
    expect(mockSleuthFetch).toHaveBeenCalledTimes(2);
    expect(balance()).toBe(1n);
  });

  it('shows loading instead of an old state on return, until the read arrives', async () => {
    const { balance } = await renderComet();
    await hide();
    await advance(60 * MINUTE);
    expect(balance()).toBe(1n);

    let resolve: (response: unknown) => void = () => undefined;
    mockSleuthFetch.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    await show();
    expect(balance()).toBe(StateType.Loading);
    expect(mockSleuthFetch).toHaveBeenCalledTimes(2);
    await act(async () => resolve(cometResponse(2)));
    expect(balance()).toBe(2n);
  });

  it('keeps an old state in a tab that was never hidden, as when reads stop answering', async () => {
    const { balance, rerender } = await renderComet();
    mockSleuthFetch.mockReturnValue(new Promise(() => undefined));
    await advance(10 * MINUTE);
    rerender({ ...START, transactions: [] });
    await advance(0);
    expect(balance()).toBe(1n);
  });

  it('keeps the state while a transaction is pending, and reads once when it settles', async () => {
    const { balance, rerender } = await renderComet();
    rerender({ ...START, transactions: PENDING });
    await advance(0);
    expect(mockSleuthFetch).toHaveBeenCalledTimes(2);
    await hide();
    await advance(60 * MINUTE);
    await show();
    expect(balance()).toBe(1n);
    expect(mockSleuthFetch).toHaveBeenCalledTimes(2);

    // Neither the shown state nor the result held back from before is shown as current.
    let resolve: (response: unknown) => void = () => undefined;
    mockSleuthFetch.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    rerender({ ...START, transactions: NONE });
    await advance(0);
    expect(balance()).toBe(StateType.Loading);
    expect(mockSleuthFetch).toHaveBeenCalledTimes(3);
    await act(async () => resolve(cometResponse(3)));
    expect(balance()).toBe(3n);
  });

  it('still reads at once when a transaction settles while hidden, and not again on return', async () => {
    const { balance, rerender } = await renderComet({ ...START, transactions: PENDING });
    await hide();
    mockSleuthFetch.mockResolvedValue(cometResponse(4));
    rerender({ ...START, transactions: NONE });
    await advance(0);
    expect(balance()).toBe(4n);
    expect(mockSleuthFetch).toHaveBeenCalledTimes(2);
    await show();
    expect(mockSleuthFetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['account', { web3: OTHER_WEB3 }, MARKET_A, OTHER_ACCOUNT],
    ['market', { market: HYDRATED_B }, MARKET_B, ACCOUNT],
  ])('shows the new %s on return after a switch while hidden', async (_name, change, market, account) => {
    const { balance, rerender, result } = await renderComet();
    await hide();
    await advance(10 * MINUTE);
    mockSleuthFetch.mockResolvedValue(cometResponse(5));
    rerender({ ...START, ...change });
    await advance(10 * MINUTE);
    expect(mockSleuthFetch).toHaveBeenCalledTimes(2);

    mockSleuthFetch.mockResolvedValue(cometResponse(6));
    await show();
    expect(mockSleuthFetch).toHaveBeenCalledTimes(3);
    expect(balance()).toBe(6n);
    expect(withCometStateSource(result.current)).toMatchObject({
      account,
      market: { cometAddress: market.marketAddress },
    });
  });
});

describe('useRewardsState in a hidden tab', () => {
  const originalFetch = globalThis.fetch;
  const mockFetch = jest.fn();
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue({ json: async () => [] });
    globalThis.fetch = mockFetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  async function renderRewards(initialProps = { web3: WEB3, transactions: NONE }) {
    const view = renderHook(({ web3, transactions }) => useRewardsState(web3, transactions).rewardsState, {
      initialProps,
    });
    await advance(1_000);
    return view;
  }

  it('loads in the background, does not poll there, and reads once on return', async () => {
    await hide();
    const { result } = await renderRewards();
    expect(result.current[0]).toBe(StateType.Hydrated);
    await advance(20 * MINUTE);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    await show();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    await advance(REWARDS_API_REFRESH_INTERVAL);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('retries a failed catch-up and reads once for a transaction that settles on return', async () => {
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { rerender } = await renderRewards({ web3: WEB3, transactions: PENDING });
    await hide();
    await advance(20 * MINUTE);
    await show();
    expect(mockFetch).toHaveBeenCalledTimes(1);

    mockFetch.mockRejectedValueOnce(new Error('offline'));
    rerender({ web3: WEB3, transactions: NONE });
    await advance(0);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    await advance(5_000);
    expect(mockFetch).toHaveBeenCalledTimes(3);
    logged.mockRestore();
  });

  it('reads the new account after a switch while hidden', async () => {
    const { rerender } = await renderRewards();
    await hide();
    rerender({ web3: OTHER_WEB3, transactions: NONE });
    await advance(1_000);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(String(mockFetch.mock.calls[1][0])).toContain(OTHER_ACCOUNT);
  });
});

describe('useWrappedPosition in a hidden tab', () => {
  const COMET = '0xc3d688B66703497DAA19211EEdff47f25384cdc3';
  const lookup = WRAPPED_MARKET_REGISTRY.lookup(1, COMET);
  if (lookup.status !== 'valid') throw new Error('the mapping must be valid');
  const routeFor = (validationKey: string): LendingRoute => ({
    kind: 'wrapped',
    chainId: 1,
    cometAddress: COMET,
    lookup,
    market: lookup.market,
    validationKey,
    reads: { isEligible: true },
    deposit: { isEligible: false, reason: 'deposits-disabled' },
    exit: { isEligible: false, reason: 'exits-disabled' },
  });
  const START = { route: routeFor('a'), account: ACCOUNT, refreshToken: 0, isSettling: false };
  const position = {} as WrappedPosition;

  async function renderPosition(initialProps = START) {
    const read = jest.fn(async () => position);
    const view = renderHook((props: typeof START) => useWrappedPosition({ ...props, provider: PROVIDER, read }), {
      initialProps,
    });
    await advance(0);
    return { ...view, read };
  }

  it('loads in the background, does not poll there, and reads once on return', async () => {
    await hide();
    const { read, result } = await renderPosition();
    expect(result.current.state.status).toBe('loaded');
    await advance(20 * MINUTE);
    expect(read).toHaveBeenCalledTimes(1);

    await show();
    expect(read).toHaveBeenCalledTimes(2);
    await advance(REFRESH_INTERVAL);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('retries a failed catch-up', async () => {
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { read, result } = await renderPosition();
    await hide();
    await advance(20 * MINUTE);
    read.mockRejectedValueOnce(new Error('offline'));
    await show();
    expect(result.current.state.status).toBe('error');
    await advance(5_000);
    expect(read).toHaveBeenCalledTimes(3);
    expect(result.current.state.status).toBe('loaded');
    logged.mockRestore();
  });

  it('reads once for a transaction that settles on return', async () => {
    const { read, rerender } = await renderPosition({ ...START, isSettling: true });
    await hide();
    await advance(20 * MINUTE);
    await show();
    expect(read).toHaveBeenCalledTimes(1);
    rerender({ ...START, refreshToken: 1 });
    await advance(0);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('reads the new account after a switch while hidden', async () => {
    const { read, rerender } = await renderPosition();
    await hide();
    rerender({ ...START, route: routeFor('b'), account: OTHER_ACCOUNT });
    await advance(0);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith(PROVIDER, lookup.market, OTHER_ACCOUNT);
  });
});
