import { mainnet } from 'viem/chains';

// The Ledger Ethereum client loads on demand, so these tests watch when its module loads, when the device
// opens, and that no failure leaves the device open. Both are fakes: no test touches WebUSB.

const ADDRESS = '0x00000000000000000000000000000000000000AA';
const PATH = "44'/60'/0'/0/0";

const mockEvents: string[] = [];
const mockLoadClient = jest.fn();
const mockConstructClient = jest.fn();
const mockGetAddress = jest.fn();
const mockCreate = jest.fn();

jest.mock('@ledgerhq/hw-app-eth', () => {
  mockEvents.push('client loaded');
  mockLoadClient();
  return {
    __esModule: true,
    default: class {
      getAddress = mockGetAddress;
      constructor(transport: unknown) {
        mockConstructClient(transport);
      }
    },
  };
});
jest.mock('@ledgerhq/hw-transport-webusb', () => ({ __esModule: true, default: { create: mockCreate } }));
// Jest cannot load wagmi's ES modules. `createConnector` returns its argument, as wagmi's does.
jest.mock('@wagmi/core', () => ({ createConnector: (createConnectorFn: unknown) => createConnectorFn }));

const chunkError = new Error('Failed to fetch dynamically imported module');
const failChunkOnce = () =>
  mockLoadClient.mockImplementationOnce(() => {
    throw chunkError;
  });

const newTransport = () => ({ close: jest.fn().mockResolvedValue(undefined) });
let transport: ReturnType<typeof newTransport>;

// Imports a fresh copy of the module, so each test starts with the client not loaded.
const loadLedger = () => import('@helpers/Ledger');

async function newConnector() {
  const { ledgerConnector } = await loadLedger();
  const config = { chains: [mainnet], emitter: { emit: jest.fn() } };
  const connector = ledgerConnector()(config as unknown as Parameters<ReturnType<typeof ledgerConnector>>[0]);
  (connector as unknown as import('@helpers/Ledger').LedgerConnector).setLedgerParams({
    pathString: PATH,
    address: ADDRESS,
  });
  return connector;
}

beforeEach(() => {
  jest.resetModules();
  jest.resetAllMocks();
  mockEvents.length = 0;
  transport = newTransport();
  mockCreate.mockImplementation(async () => {
    mockEvents.push('device opened');
    return transport;
  });
  mockGetAddress.mockResolvedValue({ address: ADDRESS });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => jest.restoreAllMocks());

describe('loading the client', () => {
  test('does not load it when the module loads or the connector is created', async () => {
    await newConnector();
    await new Promise((resolve) => setTimeout(resolve));
    expect(mockLoadClient).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  test('opens the device before the client has loaded, so the USB prompt keeps the click', async () => {
    const { getLedgerAddresses } = await loadLedger();
    const addresses = getLedgerAddresses();
    // Called in the same task as the click, not after any await.
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockLoadClient).not.toHaveBeenCalled();
    await addresses;
    expect(mockEvents).toEqual(['device opened', 'client loaded']);
  });

  test('starts loading it without waiting for the device', async () => {
    let openDevice: (opened: typeof transport) => void = () => undefined;
    mockCreate.mockReturnValueOnce(new Promise((resolve) => (openDevice = resolve)));
    const { getLedgerAddresses } = await loadLedger();
    const addresses = getLedgerAddresses();
    await new Promise((resolve) => setTimeout(resolve));
    expect(mockLoadClient).toHaveBeenCalledTimes(1);
    openDevice(transport);
    await addresses;
  });

  test('reports the device error, with no unhandled rejection, when both the device and the client fail', async () => {
    const onUnhandled = jest.fn();
    process.on('unhandledRejection', onUnhandled);
    try {
      const deviceError = new Error('No device selected');
      mockCreate.mockRejectedValueOnce(deviceError);
      failChunkOnce();
      const { getLedgerAddresses } = await loadLedger();
      await expect(getLedgerAddresses()).rejects.toBe(deviceError);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(mockLoadClient).toHaveBeenCalledTimes(1);
      expect(onUnhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('getLedgerAddresses', () => {
  test('lists both path families in order and closes the device', async () => {
    const { getLedgerAddresses } = await loadLedger();
    const legacy = ["44'/60'/0'/0", "44'/60'/0'/1", "44'/60'/0'/2"];
    const live = ["44'/60'/0'/0/0", "44'/60'/1'/0/0", "44'/60'/2'/0/0"];
    await expect(getLedgerAddresses()).resolves.toEqual({
      legacyAddresses: legacy.map((path) => [path, ADDRESS]),
      liveAddresses: live.map((path) => [path, ADDRESS]),
    });
    expect(mockConstructClient).toHaveBeenCalledWith(transport);
    expect(mockGetAddress.mock.calls).toEqual([...legacy, ...live].map((path) => [path, false]));
    expect(transport.close).toHaveBeenCalledTimes(1);
  });

  test('closes the device when the client fails to load, and a retry loads it again', async () => {
    failChunkOnce();
    const { getLedgerAddresses } = await loadLedger();
    await expect(getLedgerAddresses()).rejects.toBe(chunkError);
    expect(transport.close).toHaveBeenCalledTimes(1);

    transport = newTransport();
    await expect(getLedgerAddresses()).resolves.toHaveProperty('liveAddresses');
    expect(mockLoadClient).toHaveBeenCalledTimes(2);
    expect(transport.close).toHaveBeenCalledTimes(1);
  });

  test('closes the device when it refuses to give an address', async () => {
    const lockedError = new Error('Locked device');
    mockGetAddress.mockRejectedValueOnce(lockedError);
    const { getLedgerAddresses } = await loadLedger();
    await expect(getLedgerAddresses()).rejects.toBe(lockedError);
    expect(transport.close).toHaveBeenCalledTimes(1);
  });

  test('reports the original failure when closing the device fails too', async () => {
    failChunkOnce();
    transport.close.mockRejectedValueOnce(new Error('The device was disconnected.'));
    const { getLedgerAddresses } = await loadLedger();
    await expect(getLedgerAddresses()).rejects.toBe(chunkError);
  });
});

describe('ledgerConnector', () => {
  test('connects with the selected path and keeps the device open for signing', async () => {
    const connector = await newConnector();
    await expect(connector.connect()).resolves.toEqual({ accounts: [ADDRESS], chainId: mainnet.id });
    expect(mockConstructClient).toHaveBeenCalledWith(transport);
    expect(mockGetAddress).toHaveBeenCalledWith(PATH, false);
    expect(transport.close).not.toHaveBeenCalled();
  });

  test('closes the device when the client fails to load, and a retry connects', async () => {
    failChunkOnce();
    const connector = await newConnector();
    await expect(connector.connect()).rejects.toBe(chunkError);
    expect(transport.close).toHaveBeenCalledTimes(1);

    transport = newTransport();
    await expect(connector.connect()).resolves.toHaveProperty('accounts', [ADDRESS]);
    expect(mockLoadClient).toHaveBeenCalledTimes(2);
    expect(transport.close).not.toHaveBeenCalled();
  });

  test('closes the device when setup fails after the device opens', async () => {
    const setupError = new Error('Setup failed');
    mockConstructClient.mockImplementationOnce(() => {
      throw setupError;
    });
    const connector = await newConnector();
    await expect(connector.connect()).rejects.toBe(setupError);
    expect(transport.close).toHaveBeenCalledTimes(1);
  });
});
