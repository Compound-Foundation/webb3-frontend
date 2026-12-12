import { Contract } from '@ethersproject/contracts';

import { TokenWithAccountState } from '@types';

export function filterMap<T, U>(array: T[], callbackFn: (value: T) => U | undefined): U[] {
  return array.reduce<U[]>((acc, value) => {
    const maybeU = callbackFn(value);
    if (maybeU === undefined) {
      return acc;
    } else {
      return [...acc, maybeU];
    }
  }, []);
}

export async function tryOrDecodeError(contract: Contract, method: string, args: string[]) {
  // Note: This is a hack bc ethers seems to be broken in at least estimateGas,
  //  where it fails to parse or include the error selector from a revert.
  // So we here just try the tx, and if it fails we try to extract the error from a staticCall.
  // Hopefully we can get rid of this altogether with a future version of ethers.
  try {
    const trx = await contract[method](...args);
    console.log(trx);
  } catch (e) {
    console.error(e);
    try {
      await contract.callStatic[method](...args);
    } catch (e_) {
      if (e_ instanceof Error) {
        const match = e_.message.match(/Reverted (0x[a-fA-F0-9]*)/);
        if (match) {
          console.error('Decoded error', contract.interface.parseError(match[1]));
        }
      } else {
        console.error('Unknown decode error: ', e_);
      }
    }
  }
}

export function arrayPartition(array: TokenWithAccountState[], testFunction: (arg0: TokenWithAccountState) => boolean) {
  const matches: TokenWithAccountState[] = [];
  const nonMatches: TokenWithAccountState[] = [];

  array.forEach((element) => (testFunction(element) ? matches : nonMatches).push(element));
  return [matches, nonMatches];
}

export function convertSnakeToCamel(str: string) {
  return str.replace(/(_\w)/g, (m) => m[1].toUpperCase());
}

function isObject(item: { [x: string]: unknown }): boolean {
  return typeof item === 'object' && !Array.isArray(item) && item !== null;
}

function transformObject(obj: { [x: string]: unknown }) {
  const res: Record<string, unknown> = {};
  Object.keys(obj).forEach((key) => {
    const newKey = convertSnakeToCamel(key);
    res[newKey] = obj[key];
  });
  return res;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function convertApiResponse<T extends Record<string, any>>(response: T): Record<string, any> {
  return Object.keys(response).reduce((acc, key) => {
    const newKey = convertSnakeToCamel(key);
    return {
      ...acc,
      [newKey]: Array.isArray(response[key])
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          response[key].map((data: any) => {
            if (typeof data === 'string') return data;
            return convertApiResponse(data);
          })
        : isObject(response[key])
        ? transformObject(response[key])
        : response[key],
    };
  }, {});
}

export function noop(): void {
  // silence linter error
}
