// AC7: a production build cannot use the dev server's screening bypass. The global setup makes three builds
// in mode production, as `vite build` does, and the harness refuses to serve one that did not resolve the
// configuration it asked for (`viteApp.ts`).
//
// - The first build has no VITE_SCREENING_ENDPOINT and NODE_ENV=production: the missing endpoint with which
//   the dev server, under its default NODE_ENV, skips screening. A connected wallet must fail closed.
// - The second, the control, has the stub's endpoint and an allowed account. It must connect normally, so
//   the other cases cannot pass merely because a production build fails to connect at all.
//   It also shows when a visitor downloads the WalletConnect chunk, which only a production build emits.
// - The third has no endpoint and NODE_ENV=development, as `NODE_ENV=development vite build` does. Vite derives
//   DEV from NODE_ENV, so this build compiles DEV=true and PROD=false in mode production. The bypass also
//   requires the dev server's `import.meta.hot`, which every build replaces with undefined, so a connected
//   wallet must fail closed here too.
import fs from 'node:fs';
import path from 'node:path';

import { getAddress } from 'viem';

import {
  BYPASS_WARNING,
  connectThroughUi,
  expect,
  headerAccount,
  headerConnect,
  openApp,
  screeningOverlay,
  signingCalls,
  signingRequests,
  storedConnector,
  test,
} from '../harness/fixtures';
import type { Manifest } from '../harness/services';

const builtJavaScript = (outDir: string) =>
  fs
    .readdirSync(path.join(outDir, 'assets'))
    .filter((name) => name.endsWith('.js'))
    .map((name) => fs.readFileSync(path.join(outDir, 'assets', name), 'utf8'))
    .join('\n');

/** The name of the build's chunk that holds the WalletConnect provider, found by a server only it contacts. */
const walletConnectChunk = (outDir: string) => {
  const assets = path.join(outDir, 'assets');
  const chunks = fs
    .readdirSync(assets)
    .filter((name) => name.endsWith('.js'))
    .filter((name) => fs.readFileSync(path.join(assets, name), 'utf8').includes('pulse.walletconnect.org'));
  expect(chunks, 'one chunk holds the WalletConnect provider').toHaveLength(1);
  return chunks[0];
};

const production = (manifest: Manifest) => {
  if (manifest.production.isSkipped) throw new Error('production builds were skipped');
  return manifest.production;
};

test.describe('production build without a screening endpoint', { tag: ['@AC7'] }, () => {
  test.use({ appTarget: 'prod-missing-endpoint' });

  test('was built as production, with no screening endpoint', async ({ manifest, appOrigin }) => {
    const build = production(manifest).missingEndpoint;
    expect(appOrigin).toBe(build.origin);
    expect(build.resolved).toEqual({ mode: 'production', isProduction: true, DEV: false, PROD: true });
    expect(Object.keys(build.environment)).not.toContain('VITE_SCREENING_ENDPOINT');
    const javaScript = builtJavaScript(build.outDir);
    expect(javaScript.includes('SCREENING_ENDPOINT_NOT_CONFIGURED'), 'the build has no screening endpoint').toBe(true);
    // Not a gate: whether the bundle keeps the bypass branch and its warning text depends on how Rollup folds
    // `SCREENING_DISABLED`, and a branch it keeps cannot run while the flag is false. The next test is the
    // gate: a connected wallet must fail closed.
    test.info().annotations.push({
      type: 'bypass text in bundle',
      description: String(javaScript.includes(BYPASS_WARNING)),
    });
  });

  test('a connected wallet fails closed: the app disconnects and nothing is signed', async ({
    page,
    wallet,
    consoleMessages,
  }) => {
    const { address } = await wallet.newAccount({ usdc: '1000', screening: 'allowed' });
    await wallet.select(address);
    await openApp(page);
    await connectThroughUi(page, wallet);
    await expect(screeningOverlay(page)).toBeVisible({ timeout: 30_000 });
    await expect(headerConnect(page)).toBeVisible();
    await expect(headerAccount(page, getAddress(address))).toHaveCount(0);
    expect(await storedConnector(page)).toBeNull();
    await expect(page.getByRole('button', { name: 'Supply USDC' })).toBeDisabled();
    expect(await signingRequests(wallet)).toEqual([]);
    expect(await signingCalls(wallet)).toEqual([]);
    // The stub would have allowed the account, but the build has no endpoint, so it was never asked.
    expect(await wallet.screeningLog()).toEqual([]);
    expect(consoleMessages.filter((message) => message.includes(BYPASS_WARNING))).toEqual([]);
  });
});

test.describe('production build with the screening endpoint (control)', { tag: ['@AC7'] }, () => {
  test.use({ appTarget: 'prod-allowed' });

  test('was built as production, with the stub endpoint', async ({ manifest }) => {
    const build = production(manifest).allowed;
    expect(build.resolved).toEqual({ mode: 'production', isProduction: true, DEV: false, PROD: true });
    const javaScript = builtJavaScript(build.outDir);
    expect(javaScript.includes(build.environment.VITE_SCREENING_ENDPOINT), 'the build has the stub endpoint').toBe(
      true
    );
  });

  test('an allowed wallet connects and can ask for a transaction', async ({
    page,
    wallet,
    appOrigin,
    consoleMessages,
  }) => {
    const address = getAddress((await wallet.newAccount({ usdc: '1000', screening: 'allowed' })).address);
    await wallet.select(address);
    await openApp(page);
    await connectThroughUi(page, wallet);
    await expect(headerAccount(page, address)).toBeVisible();
    expect(await wallet.screeningLog()).toEqual([
      expect.objectContaining({ address: address.toLowerCase(), origin: appOrigin, outcome: 'answered' }),
    ]);
    await page.getByRole('button', { name: 'Supply USDC' }).click();
    await page.getByRole('textbox', { name: '0' }).fill('1');
    await page.getByRole('button', { name: 'Approve & Add' }).click();
    const request = await wallet.waitForRequest({ method: 'eth_sendTransaction' });
    expect(getAddress((request.params as [{ from: string }])[0].from)).toBe(address);
    await wallet.reject(request.id);
    expect(consoleMessages.filter((message) => message.includes(BYPASS_WARNING))).toEqual([]);
  });

  test('downloads WalletConnect only once the user chooses it', async ({ page, manifest }) => {
    const chunk = walletConnectChunk(production(manifest).allowed.outDir);
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    await openApp(page);
    await page.waitForLoadState('networkidle');
    expect(requests.some((url) => url.includes('/assets/'))).toBe(true);
    expect(requests.filter((url) => url.endsWith(chunk) || /walletconnect|web3modal/i.test(url))).toEqual([]);
    await headerConnect(page).click();
    const download = page.waitForResponse((response) => response.url().endsWith(chunk));
    await page.getByText('WalletConnect', { exact: true }).click();
    expect((await download).status()).toBe(200);
  });

  test('asks the user to reload when the WalletConnect chunk is gone', async ({ page, manifest }) => {
    const chunk = walletConnectChunk(production(manifest).allowed.outDir);
    await page.route(`**/${chunk}`, (route) => route.fulfill({ status: 404 }));
    // On mobile the header follows the scroll, so the user can connect with the top of the page out of view.
    await page.setViewportSize({ width: 390, height: 800 });
    await openApp(page);
    await page.evaluate(() => window.scrollTo(0, 400));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await page.locator('.button--connect-wallet--mobile').click();
    await page.getByText('WalletConnect', { exact: true }).click();
    await expect(
      page.getByText('WalletConnect could not be loaded. Please reload the page and try again.')
    ).toBeInViewport();
    expect(await storedConnector(page)).toBeNull();
  });
});

test.describe('production build with NODE_ENV=development', { tag: ['@AC7'] }, () => {
  test.use({ appTarget: 'prod-development-node-env' });

  test('was built in mode production with DEV=true, with no screening endpoint', async ({ manifest, appOrigin }) => {
    const build = production(manifest).developmentNodeEnv;
    expect(appOrigin).toBe(build.origin);
    expect(build.resolved).toEqual({ mode: 'production', isProduction: false, DEV: true, PROD: false });
    expect(Object.keys(build.environment)).not.toContain('VITE_SCREENING_ENDPOINT');
    expect(
      builtJavaScript(build.outDir).includes('SCREENING_ENDPOINT_NOT_CONFIGURED'),
      'the build has no screening endpoint'
    ).toBe(true);
  });

  test('cannot use the dev-only screening bypass', async ({ page, wallet, consoleMessages }) => {
    const { address } = await wallet.newAccount({ usdc: '1000', screening: 'allowed' });
    await wallet.select(address);
    await openApp(page);
    await connectThroughUi(page, wallet);
    await expect(screeningOverlay(page)).toBeVisible({ timeout: 30_000 });
    await expect(headerConnect(page)).toBeVisible();
    await expect(headerAccount(page, getAddress(address))).toHaveCount(0);
    expect(await storedConnector(page)).toBeNull();
    await expect(page.getByRole('button', { name: 'Supply USDC' })).toBeDisabled();
    expect(await signingRequests(wallet)).toEqual([]);
    expect(await signingCalls(wallet)).toEqual([]);
    // The stub would have allowed the account, but the build has no endpoint, so it was never asked.
    expect(await wallet.screeningLog()).toEqual([]);
    expect(consoleMessages.filter((message) => message.includes(BYPASS_WARNING))).toEqual([]);
  });
});
