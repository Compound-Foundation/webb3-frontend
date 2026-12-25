// These tests run the app's real Wagmi config, connectors and Web3Provider. Only the WalletConnect provider
// package is a stub, which counts how often the connector loads it.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router';
import { WagmiProvider } from 'wagmi';

import AlertBanner from '@components/AlertBanner';
import { initializeContext } from '@contexts/SelectedMarketContext';
import { type Web3, useWeb3Context, Web3Provider } from '@contexts/Web3Context';
import { CONNECTOR_LOCALSTORAGE_KEY } from '@helpers/constants';
import { StateType } from '@types';

const ACCOUNT = '0x1111111111111111111111111111111111111111';
const LOAD_FAILURE = 'WalletConnect could not be loaded. Please reload the page and try again.';

const mockWalletConnect = {
  loads: 0,
  failsToLoad: false,
  provider: {
    accounts: [ACCOUNT],
    chainId: 1,
    session: undefined,
    events: { setMaxListeners: jest.fn() },
    on: jest.fn(),
    removeListener: jest.fn(),
    connect: jest.fn(),
    enable: jest.fn(),
    disconnect: jest.fn(),
    request: jest.fn(),
  },
};

// The connector reads `EthereumProvider` once, straight after its dynamic import.
jest.mock('@walletconnect/ethereum-provider', () => ({
  __esModule: true,
  get EthereumProvider() {
    mockWalletConnect.loads += 1;
    if (mockWalletConnect.failsToLoad) throw new TypeError('Failed to fetch dynamically imported module');
    return { init: async () => mockWalletConnect.provider };
  },
}));
// `wagmi/connectors` imports these ESM-only packages for connectors the app does not use.
jest.mock('@gemini-wallet/core', () => ({}));
jest.mock('porto', () => ({}));
jest.mock('porto/internal', () => ({}));
jest.mock('@hooks/useAddressScreening', () => ({ useAddressScreening: () => 'allowed' }));
jest.mock('@hooks/useMarkets', () => ({ useMarkets: () => ['loading', undefined] }));

/** Lets every connector's `setup()` and the reconnect effect finish. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

/** A new page load: a new Wagmi config, whose connectors have loaded nothing. */
function openPage() {
  let config!: typeof import('@helpers/wagmiConfig').config;
  jest.isolateModules(() => {
    config = jest.requireActual<typeof import('@helpers/wagmiConfig')>('@helpers/wagmiConfig').config;
  });
  let web3!: Web3;
  const Page = () => {
    web3 = useWeb3Context();
    return <AlertBanner web3={web3} />;
  };
  initializeContext({
    selectedMarket: [StateType.Loading, undefined],
    selectMarket: jest.fn(),
    selectMarketByAddress: jest.fn(),
  });
  render(
    <WagmiProvider config={config} reconnectOnMount={false}>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <Web3Provider>
            <Page />
          </Web3Provider>
        </MemoryRouter>
      </QueryClientProvider>
    </WagmiProvider>
  );
  return { web3: () => web3, choose: (id: string) => act(() => web3.connectWallet({ kind: 'connector', id })) };
}

beforeEach(() => {
  window.localStorage.clear();
  window.scrollTo = jest.fn();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockWalletConnect.loads = 0;
  mockWalletConnect.failsToLoad = false;
  mockWalletConnect.provider.connect.mockReset().mockResolvedValue(undefined);
  mockWalletConnect.provider.enable.mockReset().mockResolvedValue([ACCOUNT]);
});

afterEach(() => jest.restoreAllMocks());

test.each([
  ['no stored wallet', null],
  ['another stored wallet', 'coinbaseWalletSDK'],
])('a page load with %s does not load WalletConnect', async (_, stored) => {
  if (stored !== null) window.localStorage.setItem(CONNECTOR_LOCALSTORAGE_KEY, stored);
  openPage();
  await settle();
  expect(mockWalletConnect.loads).toBe(0);
});

test('choosing WalletConnect loads it, connects and listens for the end of the session', async () => {
  const page = openPage();
  await settle();
  await page.choose('walletConnect');
  expect(mockWalletConnect.loads).toBe(1);
  expect(mockWalletConnect.provider.connect).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(page.web3().write).toMatchObject({ account: ACCOUNT, isActive: true }));
  expect(mockWalletConnect.provider.on).toHaveBeenCalledWith('session_delete', expect.any(Function));
  expect(window.localStorage.getItem(CONNECTOR_LOCALSTORAGE_KEY)).toBe('walletConnect');
  expect(screen.queryByText(LOAD_FAILURE)).not.toBeInTheDocument();
});

test('a page load with WalletConnect as the stored wallet loads it and reconnects', async () => {
  window.localStorage.setItem(CONNECTOR_LOCALSTORAGE_KEY, 'walletConnect');
  const page = openPage();
  await waitFor(() => expect(page.web3().write).toMatchObject({ account: ACCOUNT, isActive: true }));
  expect(mockWalletConnect.loads).toBe(1);
});

test('a failed load tells the user to reload, on every attempt', async () => {
  mockWalletConnect.failsToLoad = true;
  const page = openPage();
  await page.choose('walletConnect');
  expect(screen.getByText(LOAD_FAILURE)).toBeInTheDocument();
  expect(window.scrollTo).toHaveBeenCalledWith(0, 0);

  // The connector keeps the failed load, so a second attempt fails too, even if the file is back.
  mockWalletConnect.failsToLoad = false;
  await page.choose('walletConnect');
  expect(mockWalletConnect.loads).toBe(1);
  expect(screen.getByText(LOAD_FAILURE)).toBeInTheDocument();
  expect(window.scrollTo).toHaveBeenCalledTimes(2);
  expect(window.localStorage.getItem(CONNECTOR_LOCALSTORAGE_KEY)).toBeNull();
});

test('closing the QR code shows no load failure', async () => {
  mockWalletConnect.provider.connect.mockRejectedValue(new Error('Connection request reset. Please try again.'));
  const page = openPage();
  await page.choose('walletConnect');
  expect(mockWalletConnect.provider.connect).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(LOAD_FAILURE)).not.toBeInTheDocument();
});
