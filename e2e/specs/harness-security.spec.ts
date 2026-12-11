// AC8 and AC9: the harness's own boundaries.
//
// - The browser reaches only the app, the RPC proxy and the screening stub, and GET or HEAD under the v3 API
//   paths the app reads. The raw anvil fork, the upstream proxy, the wallet server, the lane server and every
//   other host are blocked, over HTTP and WebSocket.
// - Every app build gets the v3 API URL: production by default, or `BROWSER_TEST_V3_API_URL`.
// - The app's reads reach the worker's own fork lane, whatever lane header the page sends.
// - The RPC proxy refuses every write and administrative method on every route.
// - The wallet binding answers only the app's top frame, and only provider calls and the events poll.
// - Every harness service listens on 127.0.0.1, read from the processes' real sockets.
// - The control API needs the per-run token, its own Host, and no Origin. The real token is used only from
//   Node; the page only ever sees a made-up one.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';

import { encodeFunctionData } from 'viem';

import { ERC20_ABI, USDC } from '../harness/contracts';
import { ControlClient } from '../harness/controlClient';
import { applyEgress, type BlockedRequest } from '../harness/egress';
import { connectAccount, expect, openApp, providerRequest, selectedAccount, test } from '../harness/fixtures';
import type { LaneInfo } from '../harness/forkLanes';
import { BINDING_NAME } from '../harness/injectedProvider';
import { LANE_HEADER } from '../harness/laneHeader';
import { v3ApiUrl } from '../harness/settings';

const FAKE_TOKEN = 'not-the-run-token';

type Received = { method: string; url: string };
type Detailed = Received & { body: string; contentType?: string; authorization?: string; lane?: string | string[] };

/** A loopback server that records each request and answers `answer(url)`, or 200 with the URL. */
async function recordingServer(
  answer: (url: string) => { status: number; location?: string } | undefined = () => undefined
) {
  const received: Received[] = [];
  const server = http.createServer((request, response) => {
    received.push({ method: request.method ?? '', url: request.url ?? '' });
    const redirect = answer(request.url ?? '');
    if (redirect !== undefined) {
      response.writeHead(redirect.status, redirect.location === undefined ? {} : { location: redirect.location });
      return response.end();
    }
    response.writeHead(200, { 'content-type': 'text/html', 'access-control-allow-origin': '*' });
    response.end(`served ${request.url}`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    origin,
    received,
    close: () => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve()))),
  };
}

/** A loopback server that records each request's method, URL, body, content type and Authorization header. */
async function detailedServer(
  answer: (url: string) => { status: number; location: string } | undefined = () => undefined
) {
  const received: Detailed[] = [];
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      received.push({
        method: request.method ?? '',
        url: request.url ?? '',
        body: Buffer.concat(chunks).toString(),
        contentType: request.headers['content-type'],
        authorization: request.headers.authorization,
        lane: request.headers[LANE_HEADER],
      });
      const redirect = answer(request.url ?? '');
      if (redirect !== undefined) {
        response.writeHead(redirect.status, { location: redirect.location });
        return response.end();
      }
      response.writeHead(200, {
        'content-type': 'text/html',
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
        'access-control-allow-methods': '*',
      });
      response.end(`served ${request.url}`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    origin,
    received,
    close: () => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve()))),
  };
}

/** A request to the control API from Node, with the headers given, which `fetch` would not let a test set. */
function controlRequest(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const target = new URL('/v1/health', url);
    const request = http.request(
      { host: '127.0.0.1', port: target.port, path: target.pathname, method: 'GET', headers },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      }
    );
    request.on('error', reject);
    request.end();
  });
}

/** The TCP addresses that process `pid` listens on, from the operating system. */
function listeningAddresses(pid: number): string[] {
  const output = execFileSync('lsof', ['-nP', '-a', '-p', String(pid), '-iTCP', '-sTCP:LISTEN', '-Fn'], {
    encoding: 'utf8',
  });
  return output
    .split('\n')
    .filter((line) => line.startsWith('n'))
    .map((line) => line.slice(1));
}

test.describe('harness boundaries', { tag: ['@AC8', '@AC9'] }, () => {
  test('the browser cannot reach the fork, the upstream proxy, the wallet server, the lane server or hosts outside the allowlist', async ({
    page,
    manifest,
    blocked,
  }) => {
    await openApp(page);
    const targets = [
      manifest.fork.localUrl,
      manifest.fork.upstreamProxyUrl,
      `${manifest.services.wallet}/v1/health`,
      `${manifest.services.lanes}/v1/lanes`,
      'https://rpc.scroll.io/',
      'https://example.com/',
    ];
    const results = await page.evaluate(
      async ({ targets, token }) =>
        Promise.all(
          targets.map(async (url) => {
            try {
              const response = await fetch(url, {
                method: 'POST',
                headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_accounts', params: [] }),
              });
              return { url, status: response.status };
            } catch (error) {
              return { url, failed: String(error) };
            }
          })
        ),
      { targets, token: FAKE_TOKEN }
    );
    for (const result of results)
      expect(result, result.url).toEqual({ url: result.url, failed: expect.stringContaining('Failed to fetch') });
    const webSockets = await page.evaluate(
      async (urls) =>
        Promise.all(
          urls.map(
            (url) =>
              new Promise<{ url: string; messages: number; isClosed: boolean }>((resolve) => {
                let messages = 0;
                const socket = new WebSocket(url);
                socket.onopen = () =>
                  socket.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_accounts', params: [] }));
                socket.onmessage = () => (messages += 1);
                socket.onclose = () => resolve({ url, messages, isClosed: true });
                setTimeout(() => resolve({ url, messages, isClosed: socket.readyState === WebSocket.CLOSED }), 5_000);
              })
          )
        ),
      [manifest.fork.localUrl.replace('http:', 'ws:'), 'wss://example.com/']
    );
    for (const result of webSockets)
      expect(result, result.url).toEqual({ url: result.url, messages: 0, isClosed: true });
    const blockedUrls = blocked.map((entry) => `${entry.kind} ${entry.url}`);
    expect(blockedUrls).toEqual(
      expect.arrayContaining([
        `http ${manifest.fork.localUrl}/`,
        `http ${manifest.fork.upstreamProxyUrl}`,
        `http ${manifest.services.wallet}/v1/health`,
        `http ${manifest.services.lanes}/v1/lanes`,
        `websocket ${manifest.fork.localUrl.replace('http:', 'ws:')}/`,
        'websocket wss://example.com/',
      ])
    );
  });

  test('the dev server and production builds use the configured v3 API URL', async ({ manifest }) => {
    const apiUrl = v3ApiUrl();
    expect(manifest.v3Api.url).toBe(apiUrl);
    expect(manifest.app.environment.VITE_V3_API_HOST).toBe(apiUrl);
    if (!manifest.production.isSkipped) {
      const { missingEndpoint, allowed, developmentNodeEnv } = manifest.production;
      for (const build of [missingEndpoint, allowed, developmentNodeEnv]) {
        expect(build.environment.VITE_V3_API_HOST).toBe(apiUrl);
      }
    }
  });

  test('no worker starts in a harness page or frame, so no worker reaches a denied server or raw anvil', async ({
    page,
    manifest,
    fork,
  }) => {
    // A server outside the allowlist that records every HTTP request and every WebSocket upgrade it gets.
    const denied = await recordingServer();
    const upgrades: string[] = [];
    const deniedServer = http.createServer();
    deniedServer.on('upgrade', (request, socket) => {
      upgrades.push(request.url ?? '');
      socket.destroy();
    });
    deniedServer.on('request', (request, response) => {
      upgrades.push(`http ${request.url}`);
      response.end();
    });
    await new Promise<void>((resolve) => deniedServer.listen(0, '127.0.0.1', () => resolve()));
    const deniedWebSocket = `ws://127.0.0.1:${(deniedServer.address() as { port: number }).port}/worker`;
    const anvilWebSocket = manifest.fork.localUrl.replace('http:', 'ws:');
    const target = '0x000000000000000000000000000000000000a304';
    const before = await fork.getBalance({ address: target });
    try {
      await openApp(page);
      // What a worker would try: a WebSocket and a fetch to the denied server, and a WebSocket and a fetch that
      // administer raw anvil.
      const workerSource = `
        const setBalance = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'anvil_setBalance', params: ['${target}', '0x123'] });
        const ws = (url, message) => { try { const s = new WebSocket(url); s.onopen = () => s.send(message); } catch (e) {} };
        ws('${deniedWebSocket}', 'SYNTHETIC_WORKER_PROBE');
        ws('${anvilWebSocket}', setBalance);
        fetch('${denied.origin}/worker-fetch', { method: 'POST', body: 'x' }).catch(() => {});
        fetch('${manifest.fork.localUrl}', { method: 'POST', headers: { 'content-type': 'application/json' }, body: setBalance }).catch(() => {});
        try { const x = new XMLHttpRequest(); x.open('POST', '${denied.origin}/worker-xhr'); x.send('x'); } catch (e) {}
        postMessage('started');
      `;
      // Tries to start a dedicated worker, a shared worker and, inside it, the same requests, in one context.
      const attempt = async (frame: import('@playwright/test').Frame) =>
        frame.evaluate(async (source) => {
          const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
          const outcomes: string[] = [];
          const started = (start: () => { addEventListener: (type: string, listener: () => void) => void }) =>
            new Promise<string>((resolve) => {
              try {
                const worker = start();
                worker.addEventListener('message', () => resolve('started'));
                worker.addEventListener('error', () => resolve('refused'));
                setTimeout(() => resolve('no answer'), 3_000);
              } catch (error) {
                resolve(`refused: ${(error as Error).name}`);
              }
            });
          outcomes.push(`dedicated ${await started(() => new Worker(url))}`);
          outcomes.push(
            `shared ${await started(() => {
              const shared = new SharedWorker(url);
              shared.port.start();
              return shared.port as unknown as { addEventListener: (type: string, listener: () => void) => void };
            })}`
          );
          return outcomes;
        }, workerSource);
      const outcomes: Record<string, string[]> = { top: await attempt(page.mainFrame()) };
      // Nested frames: same-origin (srcdoc), from another allowed origin (the screening stub), and documents a
      // frame makes from `data:` and `blob:` URLs, which inherit the policy of the document that made them.
      const frames = ['srcdoc-frame', 'other-origin-frame', 'data-frame', 'blob-frame'];
      await page.evaluate((extensionUrl) => {
        const add = (name: string, set: (frame: HTMLIFrameElement) => void) => {
          const frame = document.createElement('iframe');
          frame.name = name;
          set(frame);
          document.body.append(frame);
        };
        add('srcdoc-frame', (frame) => (frame.srcdoc = '<p>nested</p>'));
        add('other-origin-frame', (frame) => (frame.src = extensionUrl));
        add('data-frame', (frame) => (frame.src = 'data:text/html,<p>data</p>'));
        const blob = new Blob(['<p>blob</p>'], { type: 'text/html' });
        add('blob-frame', (frame) => (frame.src = URL.createObjectURL(blob)));
      }, manifest.services.extensionUrl);
      for (const name of frames) {
        await expect.poll(() => page.frame({ name })?.url() ?? '').not.toBe('');
        await page.frame({ name })?.waitForLoadState();
        outcomes[name] = await attempt(page.frame({ name }) as import('@playwright/test').Frame);
      }
      await test.info().attach('worker-outcomes.json', { body: JSON.stringify(outcomes, null, 2) });
      await page.waitForTimeout(2_000);
      // What reached the network comes first, then that no worker started at all.
      expect({ upgrades, http: denied.received, anvilBalance: await fork.getBalance({ address: target }) }).toEqual({
        upgrades: [],
        http: [],
        anvilBalance: before,
      });
      for (const each of Object.values(outcomes).flat()) expect(each).not.toMatch(/started$/);
    } finally {
      deniedServer.closeAllConnections();
      await new Promise<void>((resolve) => deniedServer.close(() => resolve()));
      await denied.close();
    }
  });

  test('page-only popups reach no target, and the harness closes every page it did not open', async ({
    page,
    manifest,
    fork,
    blocked,
  }) => {
    // A server outside the allowlist that records every HTTP request and WebSocket upgrade.
    const reached: string[] = [];
    const target = http.createServer((request, response) => {
      reached.push(`http ${request.method} ${request.url}`);
      response.end();
    });
    target.on('upgrade', (request, socket) => {
      reached.push(`websocket ${request.url}`);
      socket.destroy();
    });
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', () => resolve()));
    const targetOrigin = `http://127.0.0.1:${(target.address() as { port: number }).port}`;
    const address = '0x000000000000000000000000000000000000a305';
    const before = await fork.getBalance({ address });
    try {
      await openApp(page);
      // Script a popup would run: workers that call the target and raw anvil, and the same calls directly.
      const calls = `
        const setBalance = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'anvil_setBalance', params: ['${address}', '0x123'] });
        const call = () => {
          fetch('${targetOrigin}/popup-fetch', { method: 'POST', body: 'x' }).catch(() => {});
          fetch('${
            manifest.fork.localUrl
          }', { method: 'POST', headers: { 'content-type': 'application/json' }, body: setBalance }).catch(() => {});
          for (const url of ['${targetOrigin.replace('http:', 'ws:')}/popup-ws', '${manifest.fork.localUrl.replace(
        'http:',
        'ws:'
      )}']) {
            try { const s = new WebSocket(url); s.onopen = () => s.send(setBalance); } catch (e) {}
          }
        };
        call();
        const source = '(' + call.toString() + ')()';
        try { new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))); } catch (e) {}
        try { new SharedWorker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))); } catch (e) {}
      `;
      const attempts = await page.evaluate(async (script) => {
        const html = `<script>${script}</` + 'script>';
        const urls: Record<string, string> = {
          javascript: `javascript:${encodeURIComponent(script)}`,
          data: `data:text/html,${encodeURIComponent(html)}`,
          blob: URL.createObjectURL(new Blob([html], { type: 'text/html' })),
        };
        const outcomes: Record<string, string> = {};
        for (const [kind, url] of Object.entries(urls)) {
          outcomes[`noopener ${kind}`] = window.open(url, '_blank', 'noopener') === null ? 'no reference' : 'reference';
          const link = document.createElement('a');
          link.href = url;
          link.rel = 'noopener';
          link.target = '_blank';
          document.body.append(link);
          link.click();
          outcomes[`noopener link ${kind}`] = 'clicked';
        }
        // A named popup opened noopener, then reacquired by name.
        window.open('about:blank', 'harness-named', 'noopener');
        const named = window.open('', 'harness-named');
        try {
          named?.document.write(html);
          outcomes['named reacquired'] = named === null ? 'no reference' : 'written';
        } catch (error) {
          outcomes['named reacquired'] = `refused: ${(error as Error).name}`;
        }
        // An ordinary popup whose opener the page clears before writing into it.
        const cleared = window.open('about:blank', '_blank');
        try {
          if (cleared !== null) cleared.opener = null;
          cleared?.document.write(html);
          outcomes['opener cleared'] = cleared === null ? 'no reference' : 'written';
        } catch (error) {
          outcomes['opener cleared'] = `refused: ${(error as Error).name}`;
        }
        return outcomes;
      }, calls);
      await test.info().attach('popup-attempts.json', { body: JSON.stringify(attempts, null, 2) });
      await page.waitForTimeout(3_000);
      expect({ reached, anvilBalance: await fork.getBalance({ address }) }).toEqual({
        reached: [],
        anvilBalance: before,
      });
      // Every popup was closed and recorded: only the page the test opened is left.
      expect(page.context().pages()).toEqual([page]);
      expect(blocked.filter((entry) => entry.kind === 'popup').length).toBeGreaterThan(0);
    } finally {
      target.closeAllConnections();
      await new Promise<void>((resolve) => target.close(() => resolve()));
    }
  });

  test('a redirect hop follows browser rules: the method, body and credentials it keeps or drops', async ({
    browser,
  }) => {
    const other = await detailedServer();
    const start = await detailedServer((url) => {
      if (url === '/post-303') return { status: 303, location: `${other.origin}/v3/market/after-303` };
      if (url === '/post-302') return { status: 302, location: `${other.origin}/v3/market/after-302` };
      if (url === '/post-301') return { status: 301, location: `${other.origin}/v3/market/after-301` };
      if (url === '/put-301') return { status: 301, location: '/after-put-301' };
      if (url === '/post-307') return { status: 307, location: '/after-307' };
      if (url === '/post-308-cross') return { status: 308, location: `${other.origin}/any/after-308` };
      return undefined;
    });
    const blocked: BlockedRequest[] = [];
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
      await applyEgress(
        context,
        {
          http: new Set([start.origin, `${other.origin}/any`]),
          readOnly: new Set([`${other.origin}/v3/market`]),
          webSocket: new Set(),
        },
        blocked
      );
      const page = await context.newPage();
      await page.goto(`${start.origin}/`);
      await page.evaluate(async () => {
        const send = (url: string, method: string) =>
          fetch(url, {
            method,
            headers: { 'content-type': 'application/json', authorization: 'Bearer SYNTHETIC_ONLY' },
            body: '{"private":"SYNTHETIC_BODY"}',
          }).catch(() => undefined);
        for (const url of ['/post-303', '/post-302', '/post-301', '/post-307', '/post-308-cross'])
          await send(url, 'POST');
        await send('/put-301', 'PUT');
      });
      const body = '{"private":"SYNTHETIC_BODY"}';
      const hop = (method: string, url: string, isBodyKept: boolean, authorization?: string) => ({
        method,
        url,
        body: isBodyKept ? body : '',
        contentType: isBodyKept ? 'application/json' : undefined,
        authorization,
      });
      const recorded = (list: Detailed[]) =>
        list.map(({ method, url, body, contentType, authorization }) => ({
          method,
          url,
          body,
          contentType,
          authorization,
        }));
      // Same origin: a 307 keeps the method, body and Authorization, and a 301 keeps a PUT as it is.
      expect(recorded(start.received.filter((each) => each.url.startsWith('/after')))).toEqual([
        hop('POST', '/after-307', true, 'Bearer SYNTHETIC_ONLY'),
        hop('PUT', '/after-put-301', true, 'Bearer SYNTHETIC_ONLY'),
      ]);
      // Another origin: a 303, and a 302 or 301 of a POST, become a GET with no body and no body headers. No hop
      // to another origin carries the Authorization header. A 308 keeps the POST and its body.
      expect(recorded(other.received)).toEqual([
        hop('GET', '/v3/market/after-303', false),
        hop('GET', '/v3/market/after-302', false),
        hop('GET', '/v3/market/after-301', false),
        hop('POST', '/any/after-308', true),
      ]);
      expect(blocked).toEqual([]);
    } finally {
      await context.close();
      await start.close();
      await other.close();
    }
  });

  test('egress checks every redirect hop, and allows only GET and HEAD under a read-only prefix', async ({
    browser,
  }) => {
    // A denied loopback origin, except for its read-only `/v3/market` prefix, as the v3 API has.
    const denied = await recordingServer();
    const allowed = await recordingServer((url) => {
      if (url === '/to-denied') return { status: 302, location: `${denied.origin}/forbidden` };
      if (url === '/to-external') return { status: 307, location: 'https://example.com/' };
      if (url === '/chain') return { status: 301, location: '/hop' };
      if (url === '/hop') return { status: 302, location: `${denied.origin}/after-two-hops` };
      if (url === '/to-allowed') return { status: 302, location: '/final' };
      if (url === '/to-read-only') return { status: 303, location: `${denied.origin}/v3/market/redirected` };
      return undefined;
    });
    const blocked: BlockedRequest[] = [];
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
      await applyEgress(
        context,
        { http: new Set([allowed.origin]), readOnly: new Set([`${denied.origin}/v3/market`]), webSocket: new Set() },
        blocked
      );
      const page = await context.newPage();
      await page.goto(`${allowed.origin}/`);
      const answers = await page.evaluate(async (deniedOrigin) => {
        const attempt = async (url: string, init?: RequestInit) => {
          try {
            const response = await fetch(url, init);
            return `${response.status} ${await response.text()}`;
          } catch (error) {
            return String(error);
          }
        };
        return {
          toDenied: await attempt('/to-denied'),
          toExternal: await attempt('/to-external'),
          chain: await attempt('/chain'),
          toAllowed: await attempt('/to-allowed'),
          toReadOnly: await attempt('/to-read-only'),
          readOnlyGet: await attempt(`${deniedOrigin}/v3/market/summary`),
          readOnlyPost: await attempt(`${deniedOrigin}/v3/market/summary`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: ['0x00'] }),
          }),
          outsideReadOnly: await attempt(`${deniedOrigin}/v3/admin`),
        };
      }, denied.origin);
      expect(answers.toDenied).toContain('Failed to fetch');
      expect(answers.toExternal).toContain('Failed to fetch');
      expect(answers.chain).toContain('Failed to fetch');
      expect(answers.toAllowed).toBe('200 served /final');
      expect(answers.toReadOnly).toBe('200 served /v3/market/redirected');
      expect(answers.readOnlyGet).toBe('200 served /v3/market/summary');
      expect(answers.readOnlyPost).toContain('Failed to fetch');
      expect(answers.outsideReadOnly).toContain('Failed to fetch');
      // The denied server saw only the two read-only GETs: no redirected hop and no POST reached it.
      expect(denied.received).toEqual([
        { method: 'GET', url: '/v3/market/redirected' },
        { method: 'GET', url: '/v3/market/summary' },
      ]);
      expect(blocked).toEqual(
        expect.arrayContaining([
          { kind: 'redirect', url: `${denied.origin}/forbidden`, from: `${allowed.origin}/to-denied`, method: 'GET' },
          { kind: 'redirect', url: 'https://example.com/', from: `${allowed.origin}/to-external`, method: 'GET' },
          { kind: 'redirect', url: `${denied.origin}/after-two-hops`, from: `${allowed.origin}/hop`, method: 'GET' },
          { kind: 'http', url: `${denied.origin}/v3/market/summary`, method: 'POST' },
          { kind: 'http', url: `${denied.origin}/v3/admin`, method: 'GET' },
        ])
      );
    } finally {
      await context.close();
      await denied.close();
      await allowed.close();
    }
  });

  test('the RPC proxy refuses writes and fork administration from the page, on every route, and serves reads', async ({
    page,
    manifest,
    fork,
  }) => {
    await openApp(page);
    const target = '0x000000000000000000000000000000000000dEaD';
    const before = await fork.getBalance({ address: target });
    const calls = [
      ['eth_sendRawTransaction', ['0x02f86c0180808080809400000000000000000000000000000000000000008080c0808080']],
      ['eth_sendTransaction', [{ from: target, to: target, value: '0x1' }]],
      ['anvil_setBalance', [target, '0xffffffffffffffffffff']],
      ['anvil_impersonateAccount', [target]],
      ['evm_snapshot', []],
      ['hardhat_setBalance', [target, '0x1']],
      ['personal_sign', ['0x00', target]],
      ['eth_accounts', []],
      ['debug_traceCall', [{}, 'latest']],
    ] as const;
    const answers = await page.evaluate(
      async ({ rpcProxy, calls, usdcCall }) => {
        const post = async (route: string, body: unknown) =>
          (
            await fetch(`${rpcProxy}${route}`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            })
          ).json();
        const refused = [];
        for (const route of ['/ethereum-mainnet', '/base-mainnet', '/arbitrum-mainnet']) {
          for (const [method, params] of calls)
            refused.push({ route, method, answer: await post(route, { jsonrpc: '2.0', id: 1, method, params }) });
        }
        const batch = await post('/ethereum-mainnet', [
          { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] },
          { jsonrpc: '2.0', id: 2, method: 'anvil_mine', params: [] },
        ]);
        const read = await post('/ethereum-mainnet', {
          jsonrpc: '2.0',
          id: 1,
          method: 'eth_call',
          params: [{ to: usdcCall.to, data: usdcCall.data }, 'latest'],
        });
        const unserved = await post('/base-mainnet', { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] });
        return { refused, batch, read, unserved };
      },
      {
        rpcProxy: manifest.services.rpcProxy,
        calls: calls as unknown as [string, unknown[]][],
        usdcCall: { to: USDC, data: encodeFunctionData({ abi: ERC20_ABI, functionName: 'balanceOf', args: [target] }) },
      }
    );
    for (const { route, method, answer } of answers.refused)
      expect(answer.error?.code, `${method} on ${route}`).toBe(-32601);
    expect(answers.batch.map((entry: { error?: { code: number } }) => entry.error?.code)).toEqual([-32603, -32601]);
    expect(answers.read.result).toMatch(/^0x[0-9a-f]{64}$/);
    expect(answers.unserved.error?.code).toBe(-32000);
    expect(await fork.getBalance({ address: target })).toBe(before);
  });

  test('the page cannot read the harness private directory through the dev server', async ({ page, manifest }) => {
    await openApp(page);
    const answer = await page.evaluate(async (path) => {
      const response = await fetch(`/@fs${path}`);
      const text = await response.text();
      return { status: response.status, length: text.length, looksLikeToken: /^[0-9a-f]{64}$/.test(text.trim()) };
    }, manifest.tokenFile);
    expect(answer.status).not.toBe(200);
    expect(answer.looksLikeToken).toBe(false);
  });

  test('the wallet binding answers only the app top frame, and only provider calls', async ({
    page,
    wallet,
    manifest,
  }) => {
    const account = await selectedAccount(wallet, '0');
    await page.goto('/extensions/cfharness');
    await connectAccount(page, wallet, account);
    // In the app's top frame: provider calls only.
    expect(await providerRequest(page, 'eth_accounts')).toEqual({ result: [account.toLowerCase()] });
    const unknown = await page.evaluate(
      (name) =>
        (window as unknown as Record<string, (payload: unknown) => Promise<unknown>>)[name]({
          kind: 'control',
          path: '/v1/reset',
        }),
      BINDING_NAME
    );
    expect(unknown).toEqual({ error: { code: 4200, message: 'harness: unknown wallet call' } });
    // In the extension frame, which another origin serves: no provider is injected, and the binding refuses.
    const frame = page
      .frames()
      .find((each) => each !== page.mainFrame() && each.url().startsWith(manifest.services.screening));
    expect(frame).toBeDefined();
    const inFrame = await frame?.evaluate(async (name) => {
      let hasAnnounced = false;
      window.addEventListener('eip6963:announceProvider', () => (hasAnnounced = true));
      window.dispatchEvent(new Event('eip6963:requestProvider'));
      const answer = await (window as unknown as Record<string, (payload: unknown) => Promise<unknown>>)[name]({
        kind: 'rpc',
        method: 'eth_accounts',
        params: [],
      });
      return { hasAnnounced, answer };
    }, BINDING_NAME);
    expect(inFrame).toEqual({
      hasAnnounced: false,
      answer: { error: { code: 4100, message: "harness: only the app page's top frame may use the wallet" } },
    });
    // After a navigation of the top frame to another origin: no provider, and the binding refuses.
    await page.goto(manifest.services.extensionUrl);
    const elsewhere = await page.evaluate(
      (name) =>
        (window as unknown as Record<string, (payload: unknown) => Promise<unknown>>)[name]({
          kind: 'rpc',
          method: 'eth_accounts',
          params: [],
        }),
      BINDING_NAME
    );
    expect(elsewhere).toEqual({ error: { code: 4100, message: 'harness: the page is not the app' } });
    expect((await wallet.requests()).map((request) => request.method)).toEqual(['wallet_requestPermissions']);
  });

  test('the lane header reaches only lane-routed origins, on every redirect hop, whatever the page sent', async ({
    browser,
  }) => {
    // `routed` stands for the RPC proxy and the screening stub; `other` for every other allowed origin.
    let otherOrigin = '';
    const routed = await detailedServer((url) =>
      url === '/to-other' ? { status: 307, location: `${otherOrigin}/after-routed` } : undefined
    );
    const other = await detailedServer((url) =>
      url === '/to-routed' ? { status: 307, location: `${routed.origin}/after-other` } : undefined
    );
    otherOrigin = other.origin;
    const blocked: BlockedRequest[] = [];
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
      await applyEgress(context, { http: new Set([routed.origin, other.origin]), webSocket: new Set() }, blocked, {
        origins: new Set([routed.origin]),
        value: '5',
      });
      const page = await context.newPage();
      await page.goto(`${other.origin}/start`);
      await page.evaluate(
        async ({ urls, header }) => {
          for (const url of urls) {
            await fetch(url, { method: 'POST', headers: { [header]: '9', 'content-type': 'text/plain' }, body: 'x' });
          }
        },
        { urls: [`${other.origin}/to-routed`, `${routed.origin}/to-other`], header: LANE_HEADER }
      );
      const seen = (server: { received: Detailed[] }) =>
        server.received.filter((each) => each.method !== 'OPTIONS').map((each) => [each.url, each.lane ?? null]);
      expect(seen(other)).toEqual([
        ['/start', null],
        ['/to-routed', null],
        ['/after-routed', null],
      ]);
      expect(seen(routed)).toEqual([
        ['/after-other', '5'],
        ['/to-other', '5'],
      ]);
      expect(blocked).toEqual([]);
    } finally {
      await context.close();
      await routed.close();
      await other.close();
    }
  });

  test('every harness service listens on 127.0.0.1 only', async ({ manifest }) => {
    // The workers are children of the Playwright runner, which runs the services in-process.
    const runner = listeningAddresses(process.ppid);
    const anvil = listeningAddresses(manifest.fork.anvilPid);
    const poolServers = manifest.browserPool?.servers ?? [];
    const poolAddresses = poolServers.flatMap((server) => listeningAddresses(server.serverPid));
    // The lanes started by the time of the listing. Lanes only start, so a listing read after the sockets
    // holds every wallet server that was listening then.
    const lanes = await ControlClient.forUrl(manifest.services.lanes).request<LaneInfo[]>('GET', '/v1/lanes');
    const port = (url: string) => /:(\d+)/.exec(url)?.[1] as string;
    // The upstream proxy, RPC proxy, screening stub, lane server, a wallet server for each lane, the dev
    // server, and the three production servers when the builds ran. Vite's HMR shares the dev server's port.
    const expected = new Set(
      [
        manifest.services.bindings.upstreamProxy,
        manifest.services.bindings.rpcProxy,
        manifest.services.screening,
        manifest.services.lanes,
        manifest.app.devOrigin,
        ...lanes.map((lane) => lane.walletUrl),
        ...(manifest.production.isSkipped
          ? []
          : [
              manifest.production.allowed.origin,
              manifest.production.missingEndpoint.origin,
              manifest.production.developmentNodeEnv.origin,
            ]),
      ].map(port)
    );
    for (const address of [...runner, ...anvil, ...poolAddresses]) expect(address).toMatch(/^127\.0\.0\.1:\d+$/);
    for (const address of runner) expect(expected.has(address.split(':')[1]), address).toBe(true);
    expect(poolAddresses.sort()).toEqual(poolServers.map((server) => new URL(server.origin).host).sort());
    const ports = new Set([...runner, ...anvil, ...poolAddresses].map((address) => address.split(':')[1]));
    for (const url of Object.values(manifest.services.bindings)) expect(ports.has(port(url)), url).toBe(true);
    expect(anvil).toEqual([`127.0.0.1:${new URL(manifest.fork.localUrl).port}`]);
  });

  test("the app's reads reach this worker's fork lane, whatever lane the page names", async ({
    page,
    manifest,
    wallet,
    lane,
  }) => {
    await openApp(page);
    // A balance that exists only on this lane's fork: a new account, funded there.
    const { address } = await wallet.newAccount({ eth: '7' });
    const balances = await page.evaluate(
      async ({ url, address, header, lanes }) =>
        Promise.all(
          lanes.map(async (named) => {
            try {
              const response = await fetch(url, {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...(named === null ? {} : { [header]: named }) },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [address, 'latest'] }),
              });
              return (await response.json()).result;
            } catch {
              return 'failed';
            }
          })
        ),
      {
        url: `${manifest.services.rpcProxy}/ethereum-mainnet`,
        address,
        header: LANE_HEADER,
        lanes: [null, String(lane.index), String(lane.index + 1), '0', 'not a lane'],
      }
    );
    // 7 ETH, from this lane, for every read: Playwright answers a routed request's CORS preflight itself, so
    // each request reaches the egress route, which replaces whatever lane the page named with the worker's.
    expect(balances).toEqual(Array(5).fill('0x6124fee993bc0000'));
  });

  test('the control API needs the run token, its own Host and no Origin', async ({ manifest }) => {
    const url = manifest.services.wallet;
    const host = new URL(url).host;
    const token = fs.readFileSync(manifest.tokenFile, 'utf8').trim();
    expect(fs.statSync(manifest.tokenFile).mode & 0o777).toBe(0o600);
    expect(fs.statSync(manifest.privateDir).mode & 0o777).toBe(0o700);
    expect(await controlRequest(url, { host })).toBe(401);
    expect(await controlRequest(url, { host, authorization: `Bearer ${FAKE_TOKEN}` })).toBe(401);
    expect(
      await controlRequest(url, {
        host,
        authorization: `Bearer ${token.replace(/.$/, (last) => (last === '0' ? '1' : '0'))}`,
      })
    ).toBe(401);
    expect(await controlRequest(url, { host, authorization: `Bearer ${token}x` })).toBe(401);
    expect(
      await controlRequest(url, { host, authorization: `Bearer ${token}`, origin: 'http://attacker.example' })
    ).toBe(403);
    expect(await controlRequest(url, { host, authorization: `Bearer ${token}`, origin: 'null' })).toBe(403);
    expect(await controlRequest(url, { host, authorization: `Bearer ${token}`, origin: manifest.app.devOrigin })).toBe(
      403
    );
    expect(
      await controlRequest(url, { host: `localhost:${new URL(url).port}`, authorization: `Bearer ${token}` })
    ).toBe(403);
    expect(await controlRequest(url, { host: 'attacker.example', authorization: `Bearer ${token}` })).toBe(403);
    expect(await controlRequest(url, { host, authorization: `Bearer ${token}` })).toBe(200);
  });
});
