import { createConfig, http } from 'wagmi';
import { type Chain } from 'wagmi/chains';
import { injected, walletConnect, coinbaseWallet, safe } from 'wagmi/connectors';

import { CHAINS } from '@constants/chains';
import { startEip6963Watcher } from '@helpers/eip6963Security';
import { ledgerConnector } from '@helpers/Ledger';
import { SAFE_ALLOWED_DOMAINS } from '@helpers/safe';

import { WALLECT_CONNECT_PROJECT_ID } from '../../envVars';

const supportedChains = Object.values(CHAINS).map(
  (chainInfo) =>
    ({
      id: chainInfo.chainId,
      name: chainInfo.name,
      nativeCurrency: chainInfo.nativeToken,
      rpcUrls: {
        default: { http: [chainInfo.url] },
      },
      blockExplorers: {
        default: { name: 'Explorer', url: chainInfo.blockExplorerUrls[0] },
      },
    } as const satisfies Chain)
) as unknown as readonly [Chain, ...Chain[]];

const transports = Object.fromEntries(supportedChains.map((chain) => [chain.id, http()]));

const walletConnectConnector = walletConnect({ projectId: WALLECT_CONNECT_PROJECT_ID });

// `createConfig` calls each connector's `setup()`, and WalletConnect's downloads its whole provider and
// contacts its servers, for every visitor. All it adds is early listeners. `connect()` loads the provider and
// adds the listeners a session needs, and `reconnect()` loads it when WalletConnect is the stored wallet.
const lazyWalletConnect: typeof walletConnectConnector = (config) => ({
  ...walletConnectConnector(config),
  setup: async () => undefined,
});

// Register before wagmi's own discovery listener so every announcement is frozen and
// checked for RDNS conflicts before wagmi stores it.
startEip6963Watcher();

export const config = createConfig({
  chains: supportedChains,
  connectors: [
    injected(),
    lazyWalletConnect,
    coinbaseWallet({
      appName: 'Compound III',
      // Disable the Coinbase Wallet SDK's telemetry, which injects an inline
      // <script> at runtime that violates our script-src CSP. `options` is
      // required by the connector's Preference type, so keep its default.
      preference: { options: 'all', telemetry: false },
    }),
    ledgerConnector(),
    safe({ allowedDomains: SAFE_ALLOWED_DOMAINS }),
  ],
  transports,
});
