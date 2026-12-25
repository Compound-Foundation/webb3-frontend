import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import * as ActionQueueContextHelpers from '@contexts/ActionQueueContext';
import * as SelectedMarketContextHelpers from '@contexts/SelectedMarketContext';
import { STANDARD_LENDING } from '@contexts/WrappedLendingContext';
import { getMarket } from '@helpers/markets';
import { useActionQueue } from '@hooks/useActionQueue';
import { Theme } from '@hooks/useThemeManager';
import { Action, ActionType, CometState, MarketData, SelectedMarketData, StateType } from '@types';

import { mockBaseAsset } from '../../../../__tests__/mocks/mockBaseAsset';
import { mockCompCollateralAsset } from '../../../../__tests__/mocks/mockCollateralAssets';
import { MOCK_MARKETS } from '../../../../__tests__/mocks/mockMarkets';
import { mockWeb3 } from '../../../../__tests__/mocks/mockWeb3';
import { TestLendingProvider } from '../../../../__tests__/mocks/wrappedLending';
import Home from '../index';

// The position card, which holds the amount form and the queue, renders for real.
function mockStandIn() {
  return { __esModule: true, default: () => null };
}
jest.mock('../components/Masthead', () => mockStandIn());
jest.mock('../components/AssetRow', () => mockStandIn());
jest.mock('../components/InstitutionalBanner', () => mockStandIn());
jest.mock('@hooks/useWriteCometState', () => ({ useWriteCometState: () => ({}) }));

const MARKET = getMarket(MOCK_MARKETS, 1, '0xc3d688B66703497DAA19211EEdff47f25384cdc3') as MarketData;
const BASE_ASSET = mockBaseAsset({ address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' });
const COMP = mockCompCollateralAsset({ walletBalance: 10n ** 20n, allowance: 10n ** 30n });
const SUPPLY_COMP: Action = [ActionType.SupplyCollateral, COMP, 10n ** 18n];
const LOADING: CometState = [StateType.Loading, undefined];
const HYDRATED = [
  StateType.Hydrated,
  {
    baseAsset: { ...BASE_ASSET, walletBalance: 5_000_000_000n, allowance: 10n ** 30n },
    borrowAPR: 0n,
    collateralAssets: [COMP],
    collateralValue: 0n,
    earnAPR: 0n,
    liquidationCapacity: 0n,
    borrowRewardsAPR: 0n,
    supplyRewardsAPR: 0n,
    isInstitutional: false,
    isRewardsLoading: false,
    isBulkerAllowed: true,
    totalBaseSupplyUsd: 0n,
  },
] as unknown as CometState;

const selectedMarketData: SelectedMarketData = {
  selectedMarket: [StateType.Hydrated, MARKET],
  selectMarket: jest.fn(),
  selectMarketByAddress: jest.fn(),
};
SelectedMarketContextHelpers.initializeContext(selectedMarketData);

let queue: ReturnType<typeof useActionQueue>;

// The queue lives above the dashboard, as in App.
function App({ state }: { state: CometState }) {
  queue = useActionQueue(selectedMarketData.selectedMarket, jest.fn());
  ActionQueueContextHelpers.initializeContext(queue);
  const SelectedMarketContext = SelectedMarketContextHelpers.getSelectedMarketContext();
  const ActionQueueContext = ActionQueueContextHelpers.getActionQueueContext();
  return (
    <TestLendingProvider value={STANDARD_LENDING} web3={mockWeb3} market={MARKET}>
      <SelectedMarketContext.Provider value={selectedMarketData}>
        <ActionQueueContext.Provider value={queue}>
          <div id="overlay" />
          <Home
            transactions={[]}
            web3={mockWeb3}
            selectedMarketData={selectedMarketData}
            cometState={state}
            addTransaction={jest.fn()}
            switchWriteNetwork={jest.fn()}
            estimatedGasMap={new Map()}
            theme={Theme.Dark}
          />
        </ActionQueueContext.Provider>
      </SelectedMarketContext.Provider>
    </TestLendingProvider>
  );
}

// The card renders the form twice, for desktop and for mobile.
const amountInput = () => screen.getAllByPlaceholderText('0')[0];
const addButton = () => screen.getAllByRole('button', { name: 'Add Action' })[0];

describe('Home when an old Comet state goes back to loading', () => {
  it('offers nothing to submit while loading, and keeps the typed amount and the queue', () => {
    const { rerender } = render(<App state={HYDRATED} />);
    // A queued collateral supply, and an open base supply form with an amount typed in.
    act(() => {
      queue.addOrUpdateAction(SUPPLY_COMP);
      queue.setPendingAction([ActionType.Supply, BASE_ASSET, undefined]);
    });
    fireEvent.change(amountInput(), { target: { value: '1234.56' } });
    expect(addButton()).toBeEnabled();

    rerender(<App state={LOADING} />);
    expect(screen.queryByPlaceholderText('0')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Action' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit/ })).not.toBeInTheDocument();

    rerender(<App state={[...HYDRATED] as CometState} />);
    expect(amountInput()).toHaveValue('1,234.56');
    expect(addButton()).toBeEnabled();
    expect(screen.getAllByRole('button', { name: /Submit/ }).length).toBeGreaterThan(0);
  });
});
