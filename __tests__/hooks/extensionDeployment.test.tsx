import { JsonRpcProvider } from '@ethersproject/providers';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';

import { getSelectedMarketContext, initializeContext } from '@contexts/SelectedMarketContext';
import { SendWithdrawnError } from '@helpers/walletErrors';
import { Theme } from '@hooks/useThemeManager';
import Extension from '@pages/extensions/Extension';
import { MarketDataState, StateType } from '@types';

import { LEGACY_ADDRESSES } from '../mocks/legacyMarketAddresses';
import { MOCK_DEFAULT_MARKET, MockMarketsProvider } from '../mocks/mockMarkets';
import { mockWeb3 } from '../mocks/mockWeb3';

const mockAllow = jest.fn();
const mockAllowance = jest.fn(async () => ({ toBigInt: () => 0n }));
jest.mock('@ethersproject/contracts', () => ({
  ...jest.requireActual('@ethersproject/contracts'),
  Contract: jest.fn(() => ({ allowance: mockAllowance, allow: mockAllow, estimateGas: { allow: jest.fn() } })),
}));

test('the extension checks the pinned Bulker and withdraws a pending approval when the deployment disappears', async () => {
  const provider = new JsonRpcProvider('http://127.0.0.1:8545', 1);
  const account = '0x0000000000000000000000000000000000000001';
  const web3 = { ...mockWeb3, write: { ...mockWeb3.write, provider, account } };
  const addTransaction = jest.fn();
  const selectMarket = jest.fn();
  const selectMarketByAddress = jest.fn();
  const renderExtension = (selectedMarket: MarketDataState) => {
    const context = { selectedMarket, selectMarket, selectMarketByAddress };
    initializeContext(context);
    const SelectedMarketContext = getSelectedMarketContext();
    return (
      <MemoryRouter initialEntries={['/extensions/bulker']}>
        <MockMarketsProvider>
          <SelectedMarketContext.Provider value={context}>
            <Routes>
              <Route
                path="/extensions/:extensionId"
                element={
                  <Extension
                    theme={Theme.Dark}
                    web3={web3}
                    addTransaction={addTransaction}
                    transactions={[]}
                    cometState={[StateType.Loading, undefined]}
                    setShowConnectWalletModal={jest.fn()}
                    estimatedGasMap={new Map()}
                  />
                }
              />
            </Routes>
          </SelectedMarketContext.Provider>
        </MockMarketsProvider>
      </MemoryRouter>
    );
  };
  const { rerender, unmount } = render(renderExtension([StateType.Loading, undefined]));
  rerender(renderExtension([StateType.Hydrated, MOCK_DEFAULT_MARKET]));
  fireEvent.click(await screen.findByRole('button', { name: 'Enable' }));
  const { bulker } = LEGACY_ADDRESSES.mainnetUSDC;
  expect(mockAllowance).toHaveBeenCalledWith(account, bulker);
  const [operator, , send, , , args] = addTransaction.mock.calls[0];
  expect(operator).toBe(bulker);
  expect(args).toEqual([bulker, 'true']);
  send(...args);
  expect(mockAllow).toHaveBeenCalledWith(...args);
  unmount();
  expect(() => send(...args)).toThrow(SendWithdrawnError);
  expect(mockAllow).toHaveBeenCalledTimes(1);
});
