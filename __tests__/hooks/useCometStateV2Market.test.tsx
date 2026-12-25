import { AbiCoder, ParamType } from '@ethersproject/abi';
import { JsonRpcProvider, StaticJsonRpcProvider } from '@ethersproject/providers';
import { act, renderHook } from '@testing-library/react';

import { Web3 } from '@contexts/Web3Context';
import { queryWhitelistedSupply } from '@helpers/institutionalWhitelistedSupply';
import { V2_MARKET } from '@helpers/markets';
import CometQuery from '@helpers/sleuth/out/CometQuery.sol/CometQuery.json';
import { useCometState } from '@hooks/useCometState';
import { MarketData, MarketDataState, RewardsState, StateType, Transaction } from '@types';

import { mockMarket } from '../mocks/mockMarket';
import { mockWeb3NoWallet } from '../mocks/mockWeb3';

// uuid ships ESM only, which Jest does not load here.
jest.mock('uuid', () => ({ v4: () => 'transaction' }));

// Counts the calls and keeps the real read.
jest.mock('@helpers/institutionalWhitelistedSupply', () => {
  const actual = jest.requireActual('@helpers/institutionalWhitelistedSupply');
  return { ...actual, queryWhitelistedSupply: jest.fn(actual.queryWhitelistedSupply) };
});
const whitelistedSupplySpy = queryWhitelistedSupply as jest.Mock;

const ACCOUNT = '0x00000000000000000000000000000000000000a1';
const TEN_MINUTES = 600_000;
const V3_MARKET: MarketData = mockMarket({
  marketAddress: '0x00000000000000000000000000000000000000aa',
  chainInformation: V2_MARKET.chainInformation,
});
const REWARDS: RewardsState = [StateType.Loading];
const TRANSACTIONS: Transaction[] = [];

const web3With = (account?: string): Web3 => ({
  ...mockWeb3NoWallet,
  read: {
    ...mockWeb3NoWallet.read,
    account,
    chainId: V2_MARKET.chainInformation.chainId,
    provider: { connection: { url: 'http://localhost' } } as unknown as JsonRpcProvider,
  },
});

/** A value of an ABI type: 1 for each number, and no entries for each list. */
const sampleValue = (type: ParamType): unknown => {
  if (type.baseType === 'array') return [];
  if (type.baseType === 'tuple') return type.components.map(sampleValue);
  if (type.baseType === 'address') return '0x0000000000000000000000000000000000000001';
  return type.baseType === 'string' ? 'TOKEN' : 1;
};

/** The node's answer to a CometQuery call through Sleuth, whose result is the encoded output as bytes. */
const encodedAnswer = (functionName: string) => {
  const fragment = CometQuery.abi.find(({ name }) => name === functionName);
  const outputs = (fragment?.outputs ?? []).map((output) => ParamType.from(output));
  const coder = new AbiCoder();
  return coder.encode(['bytes'], [coder.encode(outputs, outputs.map(sampleValue))]);
};

const renderCometState = (web3: Web3, market: MarketData) =>
  renderHook(
    ({ marketState }: { marketState: MarketDataState }) => useCometState(web3, marketState, TRANSACTIONS, REWARDS),
    {
      initialProps: { marketState: [StateType.Hydrated, market] as MarketDataState },
    }
  );

const advance = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

// Jest fails a test for each unhandled rejection reported while it runs. Node reports them once the
// microtask queue is empty, before the next real timer, so a test waits for one before it ends.
const realSetTimeout = setTimeout;
const flushUnhandledRejections = () => new Promise((resolve) => realSetTimeout(resolve, 0));

describe('useCometState on the V2 market', () => {
  const answerEthCall = jest.fn<Promise<string>, []>();
  const rpcSend = jest.fn((method: string) => (method === 'eth_chainId' ? Promise.resolve('0x1') : answerEthCall()));

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    // The V2 Comptroller has none of the functions CometQuery reads, so the call reverts.
    answerEthCall.mockRejectedValue(new Error('execution reverted'));
    jest.spyOn(StaticJsonRpcProvider.prototype, 'send').mockImplementation(rpcSend);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it.each([
    ['with an account', ACCOUNT],
    ['without an account', undefined],
  ])('reads nothing and rejects nothing over ten minutes of refreshes %s', async (_name, account) => {
    const { result, unmount } = renderCometState(web3With(account), V2_MARKET);
    await advance(TEN_MINUTES);
    await flushUnhandledRejections();
    unmount();

    expect({
      rpcRequests: rpcSend.mock.calls.length,
      ethCalls: answerEthCall.mock.calls.length,
      whitelistedSupplyReads: whitelistedSupplySpy.mock.calls.length,
    }).toEqual({ rpcRequests: 0, ethCalls: 0, whitelistedSupplyReads: 0 });
    expect(result.current[0]).toBe(StateType.Loading);
  });

  it.each([
    ['with an account', ACCOUNT, 'queryWithAccount', StateType.Hydrated],
    ['without an account', undefined, 'query', StateType.NoWallet],
  ])('loads a V3 market selected after V2 %s', async (_name, account, functionName, loadedState) => {
    const { result, rerender, unmount } = renderCometState(web3With(account), V2_MARKET);
    await advance(1_000);
    expect(result.current[0]).toBe(StateType.Loading);

    answerEthCall.mockClear();
    answerEthCall.mockResolvedValue(encodedAnswer(functionName));
    rerender({ marketState: [StateType.Hydrated, V3_MARKET] });
    await advance(1_000);

    expect(answerEthCall).toHaveBeenCalledTimes(1);
    expect(result.current[0]).toBe(loadedState);
    await flushUnhandledRejections();
    unmount();
  });
});
