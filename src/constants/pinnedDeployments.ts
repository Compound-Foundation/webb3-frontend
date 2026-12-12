import arbitrumUsdcRoots from 'comet/deployments/arbitrum/usdc/roots.json';
import arbitrumUsdcBridgedRoots from 'comet/deployments/arbitrum/usdc.e/roots.json';
import arbitrumUsdtRoots from 'comet/deployments/arbitrum/usdt/roots.json';
import arbitrumWethRoots from 'comet/deployments/arbitrum/weth/roots.json';
import baseAeroRoots from 'comet/deployments/base/aero/roots.json';
import baseUsdbcRoots from 'comet/deployments/base/usdbc/roots.json';
import baseUsdcRoots from 'comet/deployments/base/usdc/roots.json';
import baseUsdsRoots from 'comet/deployments/base/usds/roots.json';
import baseWethRoots from 'comet/deployments/base/weth/roots.json';
import lineaUsdcRoots from 'comet/deployments/linea/usdc/roots.json';
import lineaWethRoots from 'comet/deployments/linea/weth/roots.json';
import mainnetInstitutionalUsdcRoots from 'comet/deployments/mainnet/institutional_usdc/roots.json';
import mainnetUsdcRoots from 'comet/deployments/mainnet/usdc/roots.json';
import mainnetUsdsRoots from 'comet/deployments/mainnet/usds/roots.json';
import mainnetUsdtRoots from 'comet/deployments/mainnet/usdt/roots.json';
import mainnetWbtcRoots from 'comet/deployments/mainnet/wbtc/roots.json';
import mainnetWethRoots from 'comet/deployments/mainnet/weth/roots.json';
import mainnetWstethRoots from 'comet/deployments/mainnet/wsteth/roots.json';
import mantleUsdeRoots from 'comet/deployments/mantle/usde/roots.json';
import optimismUsdcRoots from 'comet/deployments/optimism/usdc/roots.json';
import optimismUsdtRoots from 'comet/deployments/optimism/usdt/roots.json';
import optimismWethRoots from 'comet/deployments/optimism/weth/roots.json';
import polygonUsdcRoots from 'comet/deployments/polygon/usdc/roots.json';
import polygonUsdtRoots from 'comet/deployments/polygon/usdt/roots.json';
import roninWethRoots from 'comet/deployments/ronin/weth/roots.json';
import roninWronRoots from 'comet/deployments/ronin/wron/roots.json';
import scrollUsdcRoots from 'comet/deployments/scroll/usdc/roots.json';
import unichainUsdcRoots from 'comet/deployments/unichain/usdc/roots.json';
import unichainWethRoots from 'comet/deployments/unichain/weth/roots.json';

type Deployment = {
  roots: { comet: string; bulker: string; rewards: string };
  symbol: string;
  slug?: string;
};

// The selector lists these deployments first. The symbol and slug bind each dashboard URL to its deployment.
export const PINNED_DEPLOYMENTS: ReadonlyMap<string, Deployment> = new Map<string, Deployment>([
  ['1:usdc', { roots: mainnetUsdcRoots, symbol: 'USDC' }],
  ['1:weth', { roots: mainnetWethRoots, symbol: 'ETH' }],
  ['1:usdt', { roots: mainnetUsdtRoots, symbol: 'USDT' }],
  ['1:wsteth', { roots: mainnetWstethRoots, symbol: 'wstETH' }],
  ['1:usds', { roots: mainnetUsdsRoots, symbol: 'USDS' }],
  ['1:wbtc', { roots: mainnetWbtcRoots, symbol: 'WBTC' }],
  ['1:institutional_usdc', { roots: mainnetInstitutionalUsdcRoots, symbol: 'USDC', slug: 'usdc-institutional' }],
  ['137:usdc', { roots: polygonUsdcRoots, symbol: 'USDC.e' }],
  ['137:usdt', { roots: polygonUsdtRoots, symbol: 'USDT0' }],
  ['42161:usdc', { roots: arbitrumUsdcRoots, symbol: 'USDC' }],
  ['42161:usdc.e', { roots: arbitrumUsdcBridgedRoots, symbol: 'USDC.e' }],
  ['42161:weth', { roots: arbitrumWethRoots, symbol: 'ETH' }],
  ['42161:usdt', { roots: arbitrumUsdtRoots, symbol: 'USD₮0' }],
  ['10:usdc', { roots: optimismUsdcRoots, symbol: 'USDC' }],
  ['10:usdt', { roots: optimismUsdtRoots, symbol: 'USDT' }],
  ['10:weth', { roots: optimismWethRoots, symbol: 'ETH' }],
  ['8453:usdc', { roots: baseUsdcRoots, symbol: 'USDC' }],
  ['8453:usdbc', { roots: baseUsdbcRoots, symbol: 'USDbC' }],
  ['8453:usds', { roots: baseUsdsRoots, symbol: 'USDS' }],
  ['8453:weth', { roots: baseWethRoots, symbol: 'ETH' }],
  ['8453:aero', { roots: baseAeroRoots, symbol: 'AERO' }],
  ['534352:usdc', { roots: scrollUsdcRoots, symbol: 'USDC' }],
  ['5000:usde', { roots: mantleUsdeRoots, symbol: 'USDe' }],
  ['59144:usdc', { roots: lineaUsdcRoots, symbol: 'USDC' }],
  ['130:usdc', { roots: unichainUsdcRoots, symbol: 'USDC' }],
  ['130:weth', { roots: unichainWethRoots, symbol: 'ETH' }],
  ['2020:weth', { roots: roninWethRoots, symbol: 'WETH' }],
  ['2020:wron', { roots: roninWronRoots, symbol: 'RON' }],
  ['59144:weth', { roots: lineaWethRoots, symbol: 'ETH' }],
]);
