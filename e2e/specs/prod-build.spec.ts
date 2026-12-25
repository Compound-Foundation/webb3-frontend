// AC7: a production build cannot use the dev server's screening bypass. The global setup makes three builds
// in mode production, as `vite build` does, and the harness refuses to serve one that did not resolve the
// configuration it asked for (`viteApp.ts`).
//
// - The first build has no VITE_SCREENING_ENDPOINT and NODE_ENV=production: the missing endpoint with which
//   the dev server, under its default NODE_ENV, skips screening. A connected wallet must fail closed.
// - The second, the control, has the stub's endpoint and an allowed account. It must connect normally, so
//   the other cases cannot pass merely because a production build fails to connect at all.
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

test.describe('production build and the market summary preload', () => {
  test.use({ appTarget: 'prod-allowed' });

  // The first summary request must use the preloaded response, so the preload adds no request. Every later one
  // must be `no-cache`, because WebKit answers a plain one with the preloaded response again. This Chromium run
  // checks the requests the build makes, not WebKit's behaviour.
  test('makes one network request per summary fetch, and only the first fetch is plain', async ({ page, manifest }) => {
    const summaryUrl = `${manifest.app.environment.VITE_V3_API_HOST}/market/all-networks/all-contracts/summary`;
    await page.addInitScript((url) => {
      const fetches: (string | undefined)[] = [];
      Object.assign(window, { summaryFetches: fetches });
      const original = window.fetch;
      window.fetch = (input, init) => {
        if (input === url) fetches.push(init?.cache ?? 'plain');
        return original(input, init);
      };
    }, summaryUrl);
    const requests: string[] = [];
    page.on('request', (request) => {
      if (request.url() === summaryUrl) requests.push(request.method());
    });
    const summaryFetches = () =>
      page.evaluate(() => (window as unknown as { summaryFetches: string[] }).summaryFetches);

    await openApp(page);
    // A tab return makes React Query fetch the summary again, whatever the page load did.
    const fetchesOnLoad = (await summaryFetches()).length;
    await expect
      .poll(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
        return (await summaryFetches()).length;
      })
      .toBeGreaterThan(fetchesOnLoad);
    const fetches = await summaryFetches();
    expect(fetches).toEqual(['plain', ...fetches.slice(1).map(() => 'no-cache')]);
    await expect.poll(() => requests.length).toBe((await summaryFetches()).length);
    expect(requests.every((method) => method === 'GET')).toBe(true);
  });
});
