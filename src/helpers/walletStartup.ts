import type { WriteWeb3 } from '@contexts/Web3Context';

import { CONNECTOR_LOCALSTORAGE_KEY } from './constants';

/**
 * Whether an account can still arrive without the user connecting a wallet, while none is known yet.
 * The first reads then wait briefly for it, so that they are not made again with the account.
 *
 * `disconnected` alone does not mean that no wallet is coming: wagmi starts there, and address
 * screening starts `idle`, even when a wallet is about to reconnect. The routes to an account are:
 * - Web3Provider reconnects the stored connector.
 * - Web3Provider takes the watched account from `?account=`.
 * - SafeAutoConnect connects inside a frame, without a stored connector.
 * - An announced wallet connects itself through wagmi. Nothing shows this in advance, but once wagmi
 *   has left `disconnected`, the account is only waiting to be screened.
 *
 * This decides only when to read. If it is wrong, the reads are made again once the account arrives.
 */
export function isAccountExpected(status: WriteWeb3['status']): boolean {
  return (
    status !== 'disconnected' ||
    window.localStorage.getItem(CONNECTOR_LOCALSTORAGE_KEY) !== null ||
    new URLSearchParams(window.location.search).has('account') ||
    window.parent !== window
  );
}
