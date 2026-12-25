import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

import '@testing-library/jest-dom';
import RewardsButton from '@components/RewardsButton';
import { getActionQueueContext, initializeContext as initializeActionQueue } from '@contexts/ActionQueueContext';
import RewardsStateContext from '@contexts/RewardsStateContext';
import {
  getSelectedMarketContext,
  initializeContext as initializeSelectedMarket,
} from '@contexts/SelectedMarketContext';
import type { Web3 } from '@contexts/Web3Context';
import { useRewardsState } from '@hooks/useRewardsState';
import { ActionQueue, SelectedMarketData, StateType, Transaction, TransactionState } from '@types';

import { MOCK_DEFAULT_MARKET, MockMarketsProvider } from '../mocks/mockMarkets';
import { mockWeb3, mockWeb3NoWallet } from '../mocks/mockWeb3';
import { setTabVisibility } from '../mocks/tabVisibility';

const ACCOUNT = '0x00000000000000000000000000000000000000a1';
const OTHER_ACCOUNT = '0x00000000000000000000000000000000000000b2';
const ADDRESS = '0x0000000000000000000000000000000000000001';
const LINEA = 59144;

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const web3For = (account: string): Web3 => ({
  ...mockWeb3,
  read: { ...mockWeb3.read, account },
  write: { ...mockWeb3.write, account },
});
const WEB3 = web3For(ACCOUNT);
const OTHER_WEB3 = web3For(OTHER_ACCOUNT);

const NONE: Transaction[] = [];
const pending = (id: string): Transaction[] => [
  {
    id,
    key: ADDRESS,
    networkId: 1,
    networkName: 'homestead',
    description: 'Claim Rewards',
    nonce: 1,
    state: TransactionState.Pending,
    hash: `0x${'ab'.repeat(32)}`,
  } as Transaction,
];

const rewardsOf = (amountOwed: number) => [
  {
    chain_id: LINEA,
    base_asset: {
      address: ADDRESS,
      decimals: 6,
      min_borrow: '1',
      description: 'USDC',
      price_feed: ADDRESS,
      symbol: 'USDC',
    },
    comet: { address: ADDRESS },
    comet_rewards: { address: ADDRESS },
    reward_asset: { address: ADDRESS, decimals: 18, description: 'Compound', price: '50', symbol: 'COMP' },
    amount_owed: String(amountOwed),
    borrow_balance: '0',
    supply_balance: '0',
    wallet_balance: '0',
  },
];
const respond = (amountOwed: number) => ({ json: async () => rewardsOf(amountOwed) });

const originalFetch = globalThis.fetch;
const mockFetch = jest.fn();
const reads = () => mockFetch.mock.calls.length;

const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
// Waits for the first read of an account, however long the hook waits for the wallet before it.
const untilRead = async (part: string) => {
  const isRead = () => mockFetch.mock.calls.some(([url]) => String(url).includes(part));
  await advance(0);
  for (let i = 0; i < 20 && !isRead(); i++) await advance(100);
  expect(isRead()).toBe(true);
};
const show = () => act(async () => setTabVisibility('visible'));
const hide = () => act(async () => setTabVisibility('hidden'));

const selected: SelectedMarketData = {
  selectedMarket: [StateType.Hydrated, MOCK_DEFAULT_MARKET],
  selectMarket: jest.fn(),
  selectMarketByAddress: jest.fn(),
};

type Props = { web3: Web3; transactions: Transaction[]; mobile?: boolean };
const seenStates: StateType[] = [];

function Rewards({ web3, transactions, mobile }: Props) {
  const { rewardsState, refreshOldRewards } = useRewardsState(web3, transactions);
  seenStates.push(rewardsState[0]);
  const ActionQueueContext = getActionQueueContext();
  const SelectedMarketContext = getSelectedMarketContext();
  return (
    <SelectedMarketContext.Provider value={selected}>
      <ActionQueueContext.Provider value={{} as ActionQueue}>
        <RewardsStateContext.Provider value={rewardsState}>
          <output>{`${rewardsState[0]}:${rewardsState[1]?.length ?? 0}`}</output>
          <RewardsButton web3={web3} mobile={mobile} onOpen={refreshOldRewards} />
        </RewardsStateContext.Provider>
      </ActionQueueContext.Provider>
    </SelectedMarketContext.Provider>
  );
}

async function renderRewards(props: Partial<Props> = {}) {
  const initial = { web3: WEB3, transactions: NONE, ...props };
  const ui = (next: Partial<Props>) => (
    <MemoryRouter>
      <MockMarketsProvider>
        <Rewards {...initial} {...next} />
      </MockMarketsProvider>
    </MemoryRouter>
  );
  const view = render(ui({}));
  await untilRead(initial.web3.write.account ?? '');
  return { ...view, update: (next: Partial<Props>) => act(async () => view.rerender(ui(next))) };
}

// The button shows the claimable amount with 4 decimals, and nothing before the rewards load.
const button = () => document.querySelector('.rewards-button .button, .header__wallet-menu__rewards');
const click = () => act(async () => void fireEvent.click(button() as Element));
const shows = (amount: string) => expect(button()).toHaveTextContent(amount);

beforeAll(() => {
  initializeActionQueue({} as ActionQueue);
  initializeSelectedMarket(selected);
});
beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockFetch.mockReset().mockImplementation(async () => respond(1));
  globalThis.fetch = mockFetch;
  seenStates.length = 0;
});
afterEach(() => {
  setTabVisibility('visible');
  globalThis.fetch = originalFetch;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('reads once every 10 minutes', async () => {
  await renderRewards();
  shows('1.0000');
  expect(reads()).toBe(1);
  await advance(10 * MINUTE - 1);
  expect(reads()).toBe(1);
  await advance(1);
  expect(reads()).toBe(2);
  await advance(10 * MINUTE);
  expect(reads()).toBe(3);
});

describe('after a failed read', () => {
  it('shows the rewards 5 seconds after a failed first load', async () => {
    mockFetch.mockRejectedValueOnce(new Error('offline'));
    await renderRewards();
    expect(button()).toBeNull();
    await advance(5 * SECOND);
    expect(reads()).toBe(2);
    shows('1.0000');
    await advance(10 * MINUTE - 1);
    expect(reads()).toBe(2);
  });

  it('recovers without a wallet, then stops reading', async () => {
    mockFetch.mockRejectedValueOnce(new Error('offline'));
    await renderRewards({ web3: mockWeb3NoWallet });
    expect(screen.getByRole('status')).toHaveTextContent(`${StateType.NoWallet}:0`);
    await advance(5 * SECOND);
    expect(reads()).toBe(2);
    expect(screen.getByRole('status')).not.toHaveTextContent(`${StateType.NoWallet}:0`);
    await advance(30 * MINUTE);
    expect(reads()).toBe(2);
  });

  it('waits longer after each failure', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));
    await renderRewards();
    for (const [index, delay] of [5, 10, 20, 40, 80, 160, 320].entries()) {
      await advance(delay * SECOND - 1);
      expect(reads()).toBe(index + 1);
      await advance(1);
      expect(reads()).toBe(index + 2);
    }
    await advance(10 * MINUTE - 1);
    expect(reads()).toBe(8);
    await advance(1);
    expect(reads()).toBe(9);
  });

  it('retries a failed timed read, and keeps the rewards meanwhile', async () => {
    await renderRewards();
    mockFetch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(respond(2));
    await advance(10 * MINUTE);
    shows('1.0000');
    await advance(5 * SECOND);
    expect(reads()).toBe(3);
    shows('2.0000');
  });
});

describe('after a transaction settles', () => {
  async function settle(update: (next: Partial<Props>) => Promise<unknown>, id = 'claim') {
    await update({ transactions: pending(id) });
    await update({ transactions: [] });
  }

  it('reads at once and once more after 6 minutes, then a full interval later', async () => {
    const { update } = await renderRewards();
    await settle(update);
    expect(reads()).toBe(2);
    mockFetch.mockImplementation(async () => respond(0));
    await advance(6 * MINUTE - 1);
    expect(reads()).toBe(2);
    shows('1.0000');
    await advance(1);
    expect(reads()).toBe(3);
    shows('0.0000');
    await advance(10 * MINUTE - 1);
    expect(reads()).toBe(3);
    await advance(1);
    expect(reads()).toBe(4);
  });

  it('reads once more only after the last of several', async () => {
    const { update } = await renderRewards();
    await settle(update, 'first');
    await advance(3 * MINUTE);
    await settle(update, 'second');
    expect(reads()).toBe(3);
    await advance(6 * MINUTE - 1);
    expect(reads()).toBe(3);
    await advance(1);
    expect(reads()).toBe(4);
  });

  it('retries the second read if it fails', async () => {
    const { update } = await renderRewards();
    await settle(update);
    mockFetch.mockRejectedValueOnce(new Error('offline'));
    await advance(6 * MINUTE);
    expect(reads()).toBe(3);
    await advance(5 * SECOND);
    expect(reads()).toBe(4);
  });

  it('leaves the second read to the return to a hidden tab, and reads once then', async () => {
    const { update } = await renderRewards();
    await settle(update);
    await hide();
    await advance(8 * MINUTE);
    expect(reads()).toBe(2);
    await show();
    expect(reads()).toBe(3);
    await hide();
    await show();
    await advance(10 * MINUTE - 1);
    expect(reads()).toBe(3);
  });

  it('reads once on return when the timed read is owed as well', async () => {
    const { update } = await renderRewards();
    await settle(update);
    await hide();
    await advance(30 * MINUTE);
    await show();
    await advance(SECOND);
    expect(reads()).toBe(3);
  });

  it('drops the second read when the account changes', async () => {
    const { update } = await renderRewards();
    await settle(update);
    await advance(MINUTE);
    await update({ web3: OTHER_WEB3, transactions: [] });
    await advance(SECOND);
    const readsAfterSwitch = reads();
    await advance(10 * MINUTE - SECOND - 1);
    expect(reads()).toBe(readsAfterSwitch);
    expect(String(mockFetch.mock.lastCall[0])).toContain(OTHER_ACCOUNT);
  });

  it('does not take an account change for a settled transaction', async () => {
    // The first account's transactions stay in the list after a switch until they settle.
    const transactions = pending('claim');
    const { update } = await renderRewards({ transactions });
    await update({ web3: OTHER_WEB3, transactions });
    await update({ web3: OTHER_WEB3, transactions: [] });
    await advance(SECOND);
    const readsAfterSwitch = reads();
    await advance(10 * MINUTE - SECOND - 1);
    expect(reads()).toBe(readsAfterSwitch);
  });

  it('leaves no timer behind on unmount', async () => {
    const { update, unmount } = await renderRewards();
    await settle(update);
    unmount();
    await advance(30 * MINUTE);
    expect(reads()).toBe(2);
  });
});

describe.each([
  ['desktop', false],
  ['mobile', true],
])('on opening the %s dropdown', (_name, mobile) => {
  it('does not read again within 5 minutes', async () => {
    await renderRewards({ mobile });
    await advance(5 * MINUTE - SECOND);
    await click();
    expect(reads()).toBe(1);
  });

  it('reads once when the rewards are older, and keeps showing them meanwhile', async () => {
    await renderRewards({ mobile });
    await advance(5 * MINUTE + SECOND);
    let resolve: (response: unknown) => void = () => undefined;
    mockFetch.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    seenStates.length = 0;

    await click();
    expect(reads()).toBe(2);
    shows('1.0000');
    // Closing does not read, nor does opening again while the read is in flight.
    await click();
    await click();
    expect(reads()).toBe(2);

    await act(async () => resolve(respond(2)));
    shows('2.0000');
    expect(seenStates).not.toContain(StateType.Loading);
    await advance(10 * MINUTE - 1);
    expect(reads()).toBe(2);
  });
});

it('skips the second read after a transaction when opening the dropdown just made it', async () => {
  const { update } = await renderRewards();
  await update({ transactions: pending('claim') });
  await update({ transactions: [] });
  await advance(5 * MINUTE + 30 * SECOND);
  await click();
  expect(reads()).toBe(3);
  await advance(MINUTE);
  expect(reads()).toBe(3);
});

it('ignores a refresh for the previous account that arrives after a switch', async () => {
  const { update } = await renderRewards();
  await advance(6 * MINUTE);
  let resolve: (response: unknown) => void = () => undefined;
  mockFetch.mockReturnValueOnce(new Promise((done) => (resolve = done)));
  await click();
  expect(reads()).toBe(2);

  mockFetch.mockImplementation(async () => respond(7));
  await update({ web3: OTHER_WEB3 });
  await untilRead(OTHER_ACCOUNT);
  expect(reads()).toBe(3);
  expect(String(mockFetch.mock.lastCall[0])).toContain(OTHER_ACCOUNT);
  shows('7.0000');
  await act(async () => resolve(respond(2)));
  shows('7.0000');
  await advance(10 * MINUTE - SECOND);
  expect(reads()).toBe(3);
});
