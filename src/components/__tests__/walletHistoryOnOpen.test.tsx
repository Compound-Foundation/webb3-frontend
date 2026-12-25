import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

import '@testing-library/jest-dom';
import { getSelectedMarketContext, initializeContext } from '@contexts/SelectedMarketContext';
import type { Web3 } from '@contexts/Web3Context';
import { TRX_HISTORY_NO_FURTHER_ITEMS } from '@helpers/constants';
import { useTransactionHistory } from '@hooks/useTransactionHistory';
import { SelectedMarketData, StateType, Transaction, TransactionState } from '@types';

import { MOCK_DEFAULT_MARKET, MockMarketsProvider } from '../../../__tests__/mocks/mockMarkets';
import { mockUnitTransactionBorrow } from '../../../__tests__/mocks/mockTransactions';
import { mockWeb3 } from '../../../__tests__/mocks/mockWeb3';
import Header from '../Header';
import WalletButton from '../WalletButton';

jest.mock('../MarketSelector', () => ({ __esModule: true, default: () => null }));
jest.mock('../RewardsButton', () => ({ __esModule: true, default: () => null }));

const RECENT_TRX_DATA = 'RECENT_TRX_DATA';
const HOUR = 3_600_000;
const REFRESH_INTERVAL = 300_000;
const ACCOUNT_A = '0x00000000000000000000000000000000000000aa';
const ACCOUNT_B = '0x00000000000000000000000000000000000000bb';

const web3For = (account?: string): Web3 => ({
  ...mockWeb3,
  read: { ...mockWeb3.read, account },
  write: { ...mockWeb3.write, account },
});

const pendingTransaction: Transaction = {
  id: '1',
  key: 'supply',
  networkId: 1,
  networkName: 'mainnet',
  description: 'Supply USDC',
  nonce: 1,
  hash: '0x1',
  state: TransactionState.Pending,
};

// Each account borrowed its own token, so the rows show whose history they are
const historyItem = (symbol: string) => ({
  ...mockUnitTransactionBorrow,
  actions: [{ ...mockUnitTransactionBorrow.actions[0], token: { symbol, address: '0x0' } }],
});
const symbolFor = (account: string) => (account === ACCOUNT_A ? 'AAA' : 'BBB');

const seedCache = (account: string) => {
  const history = { account, cursor: '', done: true, itemLimit: 3, itemCount: 1, items: [historyItem('OLD')] };
  window.localStorage.setItem(RECENT_TRX_DATA, JSON.stringify(history));
  window.localStorage.setItem(TRX_HISTORY_NO_FURTHER_ITEMS, 'true');
};
const cachedAccount = () => JSON.parse(window.localStorage.getItem(RECENT_TRX_DATA) || '{}').account;

const originalFetch = window.fetch;
const fetchMock = jest.fn();
const respond = (url: string) => ({
  ok: true,
  json: async () => ({
    cursor: '',
    done: true,
    item_limit: 3,
    items: [historyItem(symbolFor(url.split('/account/')[1].split('/')[0]))],
  }),
});

const advance = (ms: number) => act(async () => jest.advanceTimersByTime(ms));

beforeEach(() => {
  jest.useFakeTimers();
  window.localStorage.clear();
  fetchMock.mockReset().mockImplementation(async (url: string) => respond(url));
  window.fetch = fetchMock;
});

afterEach(() => {
  cleanup();
  window.fetch = originalFetch;
  jest.useRealTimers();
});

type Props = { web3: Web3; transactions?: Transaction[] };

const renderWallet = async (Component: (props: Props) => JSX.Element, initial: Props) => {
  const selected: SelectedMarketData = {
    selectedMarket: [StateType.Hydrated, MOCK_DEFAULT_MARKET],
    selectMarket: jest.fn(),
    selectMarketByAddress: jest.fn(),
  };
  initializeContext(selected);
  const SelectedMarketContext = getSelectedMarketContext();
  const tree = (props: Props) => (
    <MemoryRouter>
      <MockMarketsProvider>
        <SelectedMarketContext.Provider value={selected}>
          <Component {...props} />
        </SelectedMarketContext.Provider>
      </MockMarketsProvider>
    </MemoryRouter>
  );
  const { container, rerender } = render(tree(initial));
  await advance(0);
  const click = async (selector: string) => {
    fireEvent.click(container.querySelector(selector) as Element);
    await advance(0);
  };
  return {
    container,
    update: async (props: Props) => {
      rerender(tree(props));
      await advance(0);
    },
    toggleDropdown: () => click('.connected-wallet .dropdown > .button'),
    toggleOverlay: () => click('.button--connect-wallet--mobile'),
  };
};

const noTransactions: Transaction[] = [];

const TestHeader = ({ web3, transactions = noTransactions }: Props) => (
  <Header
    web3={web3}
    transactions={transactions}
    clearTransactions={jest.fn()}
    onConnectWalletClick={jest.fn()}
    onWalletDisconnect={jest.fn()}
  />
);

const TestWalletButton = ({ web3, transactions = noTransactions }: Props) => (
  <WalletButton
    web3={web3}
    transactions={transactions}
    clearTransactions={jest.fn()}
    onOpenWalletSelectionModal={jest.fn()}
    onClickDisconnect={jest.fn()}
  />
);

// Header also mounts WalletButton, so these cover both callers together
describe('wallet history in the header', () => {
  test('is not requested while both panels stay closed for an hour', async () => {
    const { update } = await renderWallet(TestHeader, { web3: web3For(ACCOUNT_A) });
    await update({ web3: web3For(ACCOUNT_A), transactions: [pendingTransaction] });
    await update({ web3: web3For(ACCOUNT_A), transactions: [] });
    await advance(HOUR);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each(['toggleDropdown', 'toggleOverlay'] as const)(
    '%s requests it once, then every 5 minutes',
    async (toggle) => {
      const wallet = await renderWallet(TestHeader, { web3: web3For(ACCOUNT_A) });

      await wallet[toggle]();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getAllByText(/AAA/).length).toBeGreaterThan(0);

      await advance(REFRESH_INTERVAL);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      await wallet[toggle]();
      await advance(HOUR);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    }
  );

  test('shows the cached copy at once when a panel opens', async () => {
    seedCache(ACCOUNT_A);
    fetchMock.mockReturnValue(new Promise(() => undefined));
    const { container, toggleDropdown } = await renderWallet(TestWalletButton, { web3: web3For(ACCOUNT_A) });

    await toggleDropdown();
    expect(container).toHaveTextContent('OLD');
  });

  test('renders loading rows in the mobile overlay only while it is open', async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    const { container, toggleOverlay } = await renderWallet(TestHeader, { web3: web3For(ACCOUNT_A) });
    expect(container.querySelector('.placeholder-content')).toBeNull();

    await toggleOverlay();
    expect(container.querySelectorAll('.header__wallet-menu .wallet-trx-history-row')).toHaveLength(3);
  });
});

describe('wallet history after a transaction', () => {
  test('is requested again at once while the dropdown is open', async () => {
    const web3 = web3For(ACCOUNT_A);
    const { toggleDropdown, update } = await renderWallet(TestWalletButton, { web3 });
    await toggleDropdown();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await update({ web3, transactions: [pendingTransaction] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await update({ web3, transactions: [] });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test('is requested on the next open if the transaction changed while closed', async () => {
    const web3 = web3For(ACCOUNT_A);
    const { toggleDropdown, update } = await renderWallet(TestWalletButton, { web3 });
    await toggleDropdown();
    await toggleDropdown();
    await update({ web3, transactions: [pendingTransaction] });
    await update({ web3, transactions: [] });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await toggleDropdown();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('wallet history when the account changes while the panels are closed', () => {
  test('a disconnect clears the cache and the rows', async () => {
    seedCache(ACCOUNT_A);
    const { container, update } = await renderWallet(TestHeader, { web3: web3For(ACCOUNT_A) });
    expect(container).toHaveTextContent('OLD');

    await update({ web3: web3For(undefined) });
    expect(window.localStorage.getItem(RECENT_TRX_DATA)).toBeNull();
    expect(window.localStorage.getItem(TRX_HISTORY_NO_FURTHER_ITEMS)).toBeNull();
    expect(container).not.toHaveTextContent('OLD');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('a switch clears the cache, and opening loads the new account', async () => {
    seedCache(ACCOUNT_A);
    const { container, toggleDropdown, update } = await renderWallet(TestHeader, { web3: web3For(ACCOUNT_A) });

    await update({ web3: web3For(ACCOUNT_B) });
    expect(window.localStorage.getItem(RECENT_TRX_DATA)).toBeNull();
    expect(container).not.toHaveTextContent('OLD');
    expect(fetchMock).not.toHaveBeenCalled();

    await toggleDropdown();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(container).toHaveTextContent('BBB');
    expect(cachedAccount()).toBe(ACCOUNT_B);
  });

  test.each([
    ['disconnect', undefined],
    ['switch', ACCOUNT_B],
  ])('a response that arrives after a %s is dropped', async (_, nextAccount) => {
    let answer: () => void = () => undefined;
    fetchMock.mockImplementationOnce((url: string) => new Promise((resolve) => (answer = () => resolve(respond(url)))));
    const { container, toggleOverlay, update } = await renderWallet(TestHeader, { web3: web3For(ACCOUNT_A) });
    await toggleOverlay();
    await toggleOverlay();
    await update({ web3: web3For(nextAccount) });

    answer();
    await advance(0);
    expect(window.localStorage.getItem(RECENT_TRX_DATA)).toBeNull();
    expect(container).not.toHaveTextContent('AAA');
  });
});

describe('useTransactionHistory', () => {
  const State = ({ web3, enabled }: Props & { enabled?: boolean }) => {
    const { state } = useTransactionHistory(web3, undefined, { enabled });
    return <output>{state[0]}</output>;
  };

  test('requests on mount and every 5 minutes by default, as the transactions page does', async () => {
    await renderWallet(State, { web3: web3For(ACCOUNT_A) });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('limit=30');

    await advance(HOUR);
    expect(fetchMock).toHaveBeenCalledTimes(13);
  });

  test('moves between the wallet states while disabled', async () => {
    const Disabled = (props: Props) => <State {...props} enabled={false} />;
    const { update } = await renderWallet(Disabled, { web3: web3For(undefined) });
    expect(screen.getByRole('status')).toHaveTextContent(StateType.NoWallet);

    await update({ web3: web3For(ACCOUNT_A) });
    expect(screen.getByRole('status')).toHaveTextContent(StateType.Loading);
    await update({ web3: web3For(undefined) });
    expect(screen.getByRole('status')).toHaveTextContent(StateType.NoWallet);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
