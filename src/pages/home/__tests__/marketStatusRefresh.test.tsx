import { BigNumber } from '@ethersproject/bignumber';
import { JsonRpcProvider } from '@ethersproject/providers';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import '@testing-library/jest-dom';

import { getActionQueueContext, initializeContext as initializeActionQueue } from '@contexts/ActionQueueContext';
import {
  getSelectedMarketContext,
  initializeContext as initializeSelectedMarket,
} from '@contexts/SelectedMarketContext';
import { getLatestMarketSummaryEndpoint } from '@helpers/urls';
import { useSelectedMarketState } from '@hooks/useSelectedMarket';
import { Theme } from '@hooks/useThemeManager';
import { ActionQueue, CometState, MarketStatus, StateType } from '@types';

import { mockBaseAsset } from '../../../../__tests__/mocks/mockBaseAsset';
import mockMarketListResponse from '../../../../__tests__/mocks/mockMarketListResponse.json';
import { MOCK_DEFAULT_MARKET } from '../../../../__tests__/mocks/mockMarkets';
import { mockWeb3 } from '../../../../__tests__/mocks/mockWeb3';
import Home from '../index';

const writeState = { approve: jest.fn(), supply: jest.fn(), withdraw: jest.fn() };
jest.mock('@hooks/useWriteCometState', () => ({ useWriteCometState: () => writeState }));

const mockSleuthFetch = jest.fn();
jest.mock('@helpers/sleuth/sleuth', () => {
  const Sleuth = jest.fn().mockImplementation(() => ({ fetch: (...args: unknown[]) => mockSleuthFetch(...args) }));
  return { Sleuth: Object.assign(Sleuth, { querySol: jest.fn(() => 'query') }) };
});

const cometResponse = {
  baseAsset: {
    baseAsset: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    decimals: BigNumber.from(6),
    minBorrow: BigNumber.from(0),
    name: 'USD Coin',
    priceFeed: '0x0000000000000000000000000000000000000001',
    symbol: 'USDC',
  },
  baseMinForRewards: BigNumber.from(0),
  baseTrackingBorrowSpeed: BigNumber.from(0),
  baseTrackingSupplySpeed: BigNumber.from(0),
  collateralAssets: [],
  trackingIndexScale: BigNumber.from(0),
};

const web3 = {
  ...mockWeb3,
  read: { ...mockWeb3.read, provider: { connection: { url: 'http://localhost' } } as unknown as JsonRpcProvider },
};

const actionQueue: ActionQueue = {
  addOrUpdateAction: jest.fn(),
  clearActions: jest.fn(),
  queueActions: jest.fn(),
  getActions: () => [],
  getPendingAction: () => undefined,
  removeAction: jest.fn(),
  setPendingAction: jest.fn(),
};
initializeActionQueue(actionQueue);
initializeSelectedMarket({
  selectedMarket: [StateType.Loading, undefined],
  selectMarket: jest.fn(),
  selectMarketByAddress: jest.fn(),
});

const cometState: CometState = [
  StateType.Hydrated,
  {
    baseAsset: mockBaseAsset(),
    borrowAPR: 0n,
    collateralAssets: [],
    earnAPR: 0n,
    totalBaseSupplyUsd: 0n,
    borrowRewardsAPR: 0n,
    supplyRewardsAPR: 0n,
    collateralValue: 0n,
    isBulkerAllowed: true,
    liquidationCapacity: 0n,
  },
];

// Home with the market selected from the fetched summary, as the app wires it
const App = () => {
  const selectedMarketData = useSelectedMarketState(web3);
  const SelectedMarketContext = getSelectedMarketContext();
  const ActionQueueContext = getActionQueueContext();

  return (
    <SelectedMarketContext.Provider value={selectedMarketData}>
      <ActionQueueContext.Provider value={actionQueue}>
        <Home
          transactions={[]}
          web3={web3}
          selectedMarketData={selectedMarketData}
          cometState={cometState}
          addTransaction={jest.fn()}
          switchWriteNetwork={jest.fn()}
          estimatedGasMap={new Map()}
          theme={Theme.Dark}
        />
      </ActionQueueContext.Provider>
    </SelectedMarketContext.Provider>
  );
};

let servedStatus: MarketStatus;
let fetchSpy: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  window.localStorage.clear();
  servedStatus = 'success';
  mockSleuthFetch.mockResolvedValue(cometResponse);
  fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (url !== getLatestMarketSummaryEndpoint()) throw new Error(`Unexpected request to ${url}`);
    const summaries = mockMarketListResponse.map((entry) =>
      entry.comet.address.toLowerCase() === MOCK_DEFAULT_MARKET.marketAddress.toLowerCase()
        ? { ...entry, status: servedStatus }
        : entry
    );
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(summaries)) } as Response;
  });
});

afterEach(() => {
  fetchSpy.mockRestore();
  jest.useRealTimers();
});

test('returning to the tab after a minute disables writes for a market that went into the error status', async () => {
  const queryClient = new QueryClient();
  render(
    <MemoryRouter initialEntries={['/?market=usdc-mainnet']}>
      <div id="overlay"></div>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </MemoryRouter>
  );
  await act(() => jest.advanceTimersByTimeAsync(61_000));
  expect(screen.getByRole('button', { name: /Supply USDC/ })).toBeEnabled();

  servedStatus = 'error';
  act(() => {
    window.dispatchEvent(new Event('visibilitychange'));
  });
  await act(() => jest.advanceTimersByTimeAsync(1_000));

  expect(screen.queryByRole('button', { name: /Supply USDC/ })).not.toBeInTheDocument();
  screen.getAllByRole('button').forEach((button) => expect(button).toBeDisabled());
  queryClient.clear();
});
