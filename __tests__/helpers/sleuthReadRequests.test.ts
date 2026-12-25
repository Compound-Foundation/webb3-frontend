import { Interface, ParamType } from '@ethersproject/abi';
import { fetchJson } from '@ethersproject/web';

import { CHAINS } from '@constants/chains';
import { queryWhitelistedSupply } from '@helpers/institutionalWhitelistedSupply';
import CometQuery from '@helpers/sleuth/out/CometQuery.sol/CometQuery.json';
import WhitelistedSupplyQuery from '@helpers/sleuth/out/WhitelistedSupplyQuery.sol/WhitelistedSupplyQuery.json';
import { queryCometDataWithAccount } from '@hooks/useCometState';
import { queryCometData } from '@hooks/useSelectedMarket';

import { mockMarket } from '../mocks/mockMarket';

jest.mock('uuid', () => ({ v4: () => 'test-id' }));
// Replaces the function ethers posts each JSON-RPC request with, so the readers, Sleuth and the provider are real.
jest.mock('@ethersproject/web', () => ({ ...jest.requireActual('@ethersproject/web'), fetchJson: jest.fn() }));
const mockFetchJson = jest.mocked(fetchJson);

const RPC_URL = 'http://localhost:8545';
const ACCOUNT = '0x00000000000000000000000000000000000000a1';
const SLEUTH = new Interface(['function query(bytes,bytes) public view returns (bytes)']);

function sampleValue(type: ParamType): unknown {
  if (type.baseType === 'array') return [];
  if (type.baseType === 'tuple') return type.components.map(sampleValue);
  if (type.baseType === 'string') return '';
  if (type.baseType === 'address') return ACCOUNT;
  return 1;
}

function sleuthAnswer(abi: object[], functionName: string): string {
  const query = new Interface(JSON.stringify(abi));
  const outputs = query.getFunction(functionName).outputs ?? [];
  return SLEUTH.encodeFunctionResult('query', [query.encodeFunctionResult(functionName, outputs.map(sampleValue))]);
}

const READERS = [
  {
    name: 'queryCometData',
    answer: sleuthAnswer(CometQuery.abi, 'query'),
    read: queryCometData,
  },
  {
    name: 'queryCometDataWithAccount',
    answer: sleuthAnswer(CometQuery.abi, 'queryWithAccount'),
    read: (url: string, market: ReturnType<typeof mockMarket>) => queryCometDataWithAccount(url, market, ACCOUNT),
  },
  {
    name: 'queryWhitelistedSupply',
    answer: sleuthAnswer(WhitelistedSupplyQuery.abi, 'query'),
    read: queryWhitelistedSupply,
  },
];

describe.each(READERS)('$name', ({ answer, read }) => {
  // ethers has no built-in network for Ronin (2020), unlike Ethereum mainnet
  test.each([1, 2020])('sends one eth_call and no eth_chainId on chain %i', async (chainId) => {
    const methods: string[] = [];
    mockFetchJson.mockImplementation(async (_connection, body, processResponse) => {
      const { id, method } = JSON.parse(body as string);
      methods.push(method);
      const result = method === 'eth_chainId' ? `0x${chainId.toString(16)}` : answer;
      return processResponse?.({ jsonrpc: '2.0', id, result }, { statusCode: 200, headers: {} });
    });
    const market = mockMarket({ chainInformation: CHAINS[chainId], institutional: true });

    await expect(read(RPC_URL, market)).resolves.toBeDefined();

    expect(methods).toEqual(['eth_call']);
  });
});
