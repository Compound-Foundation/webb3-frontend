## Getting Started

First, install the components:

```sh
yarn install
```

Then, to run the development server:

```bash
yarn run dev
```

Open [http://localhost:5173](http://localhost:5173) with your browser to see the result.

You can start editing the page by modifying `src/Home.tsx`. The page auto-updates as you edit the file.

[API routes](https://reactrouter.com/) can be accessed on [http://localhost:5173/markets](http://localhost:5173/markets). This endpoint can be edited in `src/Markets.tsx`.

## Manual IPFS previews

Maintainers with repository write access can preview an open PR, including one
from a fork, without merging it or copying its branch into this repository.
Once the workflow is merged into main:

1. Open **Actions → Preview PR → Run workflow**.
2. Select **main** and enter the PR number, for example **42**.
3. Run the workflow. The IPFS and Pinata links appear in the run summary and in
   the PR's existing preview comment (or a new comment if none exists).

The equivalent CLI command is:

```sh
gh workflow run preview-pr.yaml --repo Compound-Foundation/webb3-frontend --ref main -f pr_number=42
```

The workflow builds the PR's exact head commit captured at the start of the run.
Run it again to preview subsequent changes. If the PR changes or closes before
publishing finishes, links remain in the run summary and the PR comment is not
updated. A failed build does not replace the previous preview.

Fork code runs on a separate runner with read-only repository permissions and
the same public browser configuration used by the normal build (the
Vite settings in that workflow, stored as repository secrets). Those values
are embedded in the frontend bundle; private credentials must not be added to
this job. Preview origins must be allowed by the backend and wallet screening
services for full functionality.

Publishing uses the upload script and dependencies from the main commit that
started the workflow. Only static files cross from the build job; the publishing
job does not execute them or share dependency caches. Pinata credentials are
available only to the upload step. This creates a preview without changing the
production release.

## Development Environment

Developers contributing to this repo are highly encouraged to use [VS Code](https://code.visualstudio.com).

You are free to use you own preferred IDE as well and if you do we ask that you add instructions for adding Typescript types, Prettier formatting and ESLinting to your editor environment as all 3 are required and checked on any PRs.

### VS Code

First go and download vs code here: [VS Code](https://code.visualstudio.com).

Once you have downloaded then you can open the webb3 repo. The repo has a folder called `.vscode` with some configuration files.
`settings.json` - Workspace settings and is used to tell Pretter which files to format. Formatting is perfomed on save.
`extensions.json` - Recommended extensions. Here Prettier and ESlint are both specified and integrate nicely within VSCode.

Note: `.vscode/settings.json` contain workspace settings, but you are free to also specify more of your own User settings so long as they don't conflict with the workplace settings we have specifed.

Install both Prettier and ESLint through VS Code extensions. (They should show up under Extensions > Recommended)

## Required Environment Variables

Configure the application with the following environment variables:

- `VITE_V3_API_HOST` - The host endpoint used for the v3 api. The Dashboard will function without the api but the Markets page and Rewards balances are rendered from data given by the v3 api.
- Per-network RPC URLs: `VITE_MAINNET_URL`, `VITE_SEPOLIA_URL`, `VITE_POLYGON_URL`, `VITE_ARBITRUM_URL`,
  `VITE_SCROLL_URL`, `VITE_OPTIMISM_URL`, `VITE_AVALANCHE_URL`, `VITE_FUJI_URL`, `VITE_BASE_MAINNET_URL`,
  `VITE_MANTLE_URL`, `VITE_LINEA_URL`, `VITE_UNICHAIN_URL`, and `VITE_RONIN_URL` - Unset or empty values use each chain's default HTTP RPC URL. See [RPC URL Overrides](#rpc-url-overrides) for the network mapping and defaults.
- `VITE_V3_WALLET_CONNECT_PROJECT_ID` - A Wallet Connect project id used if you want the app to support Wallet Connect.
- `VITE_SCREENING_ENDPOINT` - The wallet address screening endpoint (a Cloudflare Worker that lives in a separate repo). Screening is fail-closed, so in a deployed build an unset or unreachable endpoint blocks every connected wallet.

Four optional variables turn on Sentry error reporting. With `VITE_SENTRY_DSN` unset, the app sends nothing.

- `VITE_SENTRY_DSN` - The DSN of the `webb3-frontend` project in the `compound-foundation` Sentry organization. A DSN is public, so it is safe in the bundle. CI's build reads it from the `VITE_SENTRY_DSN` repository secret, not a repository variable, and reads the source map token from the `SENTRY_AUTH_TOKEN` secret.
- `VITE_SENTRY_ENVIRONMENT` - The environment to tag events with, such as `production` or `preview`. Defaults to the Vite mode.
- `VITE_SENTRY_RELEASE` - The release to tag events with, such as the commit SHA.
- `VITE_SENTRY_TUNNEL` - The URL of the relay that forwards events to Sentry, `https://relay.compound.xyz/` in production. Ad blockers block Sentry's own hosts but not the relay, so fewer error reports are lost. The relay is the `sentry-relay-worker` in Compound-Foundation/frontend-devops. It forwards only to the `webb3-frontend` project and sends Sentry none of the browser's headers, so Sentry sees a Cloudflare address, not the user's, and records that address's country. Without this variable, the app sends events to Sentry directly. That works on previews but not on `app.compound.xyz` and `v3-app.compound.xyz`, whose CSP allows connections to `*.compound.xyz` but not to Sentry's hosts. CI reads it from the `VITE_SENTRY_TUNNEL` repository secret.

Sentry receives errors and, from 10% of page loads, a trace of the page load, its navigations, its requests and its web vitals. With an error come breadcrumbs: the clicks, navigations and request URLs that led up to it. Each page load also reports a session, so that Sentry can show the share of loads that hit an error. Sentry records no Session Replay and gets no console output, cookies, headers, request bodies or query strings. Nothing is redacted: an error, a breadcrumb or a trace can carry a wallet address, an ENS name or a transaction hash, and these are kept because they are needed to debug a report. The SDK sends no IP address, and the Sentry project's "Prevent Storing of IP Addresses" setting is on, so Sentry does not store the address its servers see. It does still record the country the report came from.

On the local dev server (`yarn dev`), leaving `VITE_SCREENING_ENDPOINT` unset skips the screening call entirely, so you can connect a wallet locally without an endpoint. Set it (e.g. in `.env.local`) to a worker that allowlists your dev origin if you need to exercise screening locally. This applies to the dev server only — `vite build` always screens.

### RPC URL Overrides

Set any of the following optional variables in `.env.local` to use a full RPC endpoint URL for that network. Each valid HTTP(S) override takes precedence over the chain's default HTTP RPC URL from `viem/chains` (also re-exported by Wagmi, `rpcUrls.default.http[0]`). Unset, empty, invalid, or non-HTTP(S) values are treated as empty and use that default.

| Variable | Network | Default URL |
| --- | --- | --- |
| `VITE_MAINNET_URL` | Ethereum mainnet | `mainnet.rpcUrls.default.http[0]` |
| `VITE_SEPOLIA_URL` | Ethereum Sepolia | `sepolia.rpcUrls.default.http[0]` |
| `VITE_POLYGON_URL` | Polygon | `polygon.rpcUrls.default.http[0]` |
| `VITE_ARBITRUM_URL` | Arbitrum | `arbitrum.rpcUrls.default.http[0]` |
| `VITE_SCROLL_URL` | Scroll | `scroll.rpcUrls.default.http[0]` |
| `VITE_OPTIMISM_URL` | Optimism | `optimism.rpcUrls.default.http[0]` |
| `VITE_AVALANCHE_URL` | Avalanche | `avalanche.rpcUrls.default.http[0]` |
| `VITE_FUJI_URL` | Avalanche Fuji | `avalancheFuji.rpcUrls.default.http[0]` |
| `VITE_BASE_MAINNET_URL` | Base | `base.rpcUrls.default.http[0]` |
| `VITE_MANTLE_URL` | Mantle | `mantle.rpcUrls.default.http[0]` |
| `VITE_LINEA_URL` | Linea | `linea.rpcUrls.default.http[0]` |
| `VITE_UNICHAIN_URL` | Unichain | `unichain.rpcUrls.default.http[0]` |
| `VITE_RONIN_URL` | Ronin | `ronin.rpcUrls.default.http[0]` |

For example, use custom Ethereum node while keeping chain defaults for other networks:

```dotenv
...
VITE_MAINNET_URL=https://ethereum-rpc.publicnode.com
...
```

Restart the dev server after changing these values. For deployed builds, set them before `yarn build`: Vite embeds `VITE_*` values in the public frontend bundle, so use only RPC credentials intended for browser exposure.

## Running the Backend Locally

Wallet balances, positions and on-chain reads need a reachable RPC endpoint for each network you use. You can set per-network [RPC URL overrides](#rpc-url-overrides), or run the `node-provider-proxy` from [`webb3-backend-api`](https://github.com/Compound-Foundation/webb3-backend-api) alongside this app using the steps below. Missing or unreachable RPC endpoints can leave the app on skeleton loaders.

1. Clone the backend repo alongside this one:
   ```sh
   git clone https://github.com/Compound-Foundation/webb3-backend-api.git
   cd webb3-backend-api/node-provider-proxy
   npm install
   ```

2. Get your own API key from an RPC provider — [Alchemy](https://dashboard.alchemy.com/) is the primary provider this proxy uses and has a free tier; Infura and QuickNode are also supported (see `src/providers.ts` for the full mapping). Do not use a production key for local dev.

3. Create `node-provider-proxy/.dev.vars` (gitignored) with your key repeated for whichever networks you need. At minimum, for the primary USDC/ETH mainnet market.  **Note:**A modern Alchemy key works across all its supported networks, so the same value can go in every `alchemy*` line:
   ```
   alchemyEthMainnet=<your Alchemy API key>
   ```
   See `wrangler.toml`'s `[vars]` block for the rest (`alchemyArbMainnet`, `alchemyPolygonMainnet`, `alchemyBaseMainnet`, etc.) if you need other networks.

4. Start the proxy over HTTPS:
   ```sh
   npx wrangler dev --local --local-protocol https
   ```
   This serves on `https://localhost:8787` with a self-signed cert. `allowedHosts` defaults to `[]` (no origin restriction) for local runs, so this bypasses the 401 issue entirely.

5. **One-time only**: visit `https://localhost:8787/` directly in your browser and click through the self-signed-certificate warning (Advanced → Proceed). Browsers remember this exception per-origin, so the frontend's requests to it will go through afterward without further prompts.

6. In this repo's `.env.local`, set full proxy URLs for each network you need, for example:
   ```
   VITE_MAINNET_URL=https://localhost:8787/ethereum-mainnet
   ```
   Restart `yarn dev` if it's already running to pickup the envvar updates

## Extensions

If you want to develop extensions, please run the extension locally (e.g. on http://localhost:5183) and then set the environment variable `VITE_{EXTENSION}_SOURCE`, e.g.:

```
VITE_COMET_MIGRATOR_SOURCE=http://localhost:5183 yarn dev
```

The app will use that address instead of the configured address to load the app `comet_migrator`.

You can also use:

```
yarn dev --mode playground
```

In playground mode, empty RPC overrides use the chain defaults, and all extensions point to `http://localhost:5183/embedded.html`. To use a local mainnet node, set `VITE_MAINNET_URL=http://localhost:8545` in `.env.playground.local` and start the node at that address.

You can also use:

```
VITE_EXTRA_EXTENSIONS=cool VITE_COOL_SOURCE=... yarn dev
```

This will add a new blank extension named `cool`.
