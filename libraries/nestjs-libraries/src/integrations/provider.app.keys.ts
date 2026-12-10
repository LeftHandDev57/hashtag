import { AsyncLocalStorage } from 'node:async_hooks';

// haSHtag: every workspace brings its own developer app (client id and secret)
// for a network. A provider reads the keys of the workspace it works for from
// here, never from the environment: the workspace is set for the whole of a
// request or a job with withProviderAppKeys, and a read outside of one, or for
// a workspace without keys, fails instead of falling back to other keys.

export interface ProviderAppKeys {
  clientId: string;
  clientSecret: string;
  // a provider specific login configuration (e.g. Meta Login for Business)
  configId?: string;
}

type ProviderAppKeysLoader = (
  organizationId: string,
  credentials: string
) => Promise<ProviderAppKeys | undefined>;

interface ProviderAppKeysScope {
  organizationId: string;
  loaded: Map<string, Promise<ProviderAppKeys | undefined>>;
}

const scope = new AsyncLocalStorage<ProviderAppKeysScope>();
let loader: ProviderAppKeysLoader | undefined;

export class MissingProviderAppKeys extends Error {
  constructor(credentials: string) {
    super(
      `This workspace has no ${credentials} app keys, a workspace admin can add them in Settings > App keys`
    );
  }
}

// Set once by the service that reads the keys from the database
export const setProviderAppKeysLoader = (load: ProviderAppKeysLoader) => {
  loader = load;
};

export const withProviderAppKeys = <T>(
  organizationId: string,
  run: () => T
): T => scope.run({ organizationId, loaded: new Map() }, run);

export const providerAppKeysOrganization = () =>
  scope.getStore()?.organizationId;

// The keys of the current workspace, undefined when there is no workspace or
// it has none (for the callers that have to answer "can't tell" instead)
export const findProviderAppKeys = async (
  credentials: string
): Promise<ProviderAppKeys | undefined> => {
  const current = scope.getStore();
  if (!current?.organizationId || !loader) {
    return undefined;
  }

  if (!current.loaded.has(credentials)) {
    current.loaded.set(
      credentials,
      loader(current.organizationId, credentials).catch(() => undefined)
    );
  }

  const keys = await current.loaded.get(credentials);
  return keys?.clientId && keys?.clientSecret ? keys : undefined;
};

export const getProviderAppKeys = async (
  credentials: string
): Promise<ProviderAppKeys> => {
  const keys = await findProviderAppKeys(credentials);
  if (!keys) {
    throw new MissingProviderAppKeys(credentials);
  }

  return keys;
};
