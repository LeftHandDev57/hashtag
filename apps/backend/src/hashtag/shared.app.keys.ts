import {
  ProviderCredentialService,
  SharedAppKeysError,
} from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/provider.credential.service';

// haSHtag: the operator command that sets LeftHandDev's shared network app
// (Meta). It runs only inside the postiz container, by someone with shell on
// the host; there is no HTTP route for it, and no workspace role reaches it.
//
//   status
//   set <network> --client-id <app id> --config-id <configuration id>   (the app secret on stdin)
//   unset <network>
//
// The secret is read from stdin only, never from an argument, and nothing it
// prints contains a value: not the id, not the secret, not in an error.

export const USAGE = [
  'Usage (inside the postiz container):',
  '  status',
  '  set <network> --client-id <app id> --config-id <configuration id>   (app secret on stdin)',
  '  unset <network>',
].join('\n');

type Service = Pick<
  ProviderCredentialService,
  'setSharedAppKeys' | 'unsetSharedAppKeys' | 'sharedStatus'
>;

const flag = (args: string[], name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};

export async function runSharedAppKeys(
  argv: string[],
  readSecret: () => Promise<string>,
  service: Service,
  out: (line: string) => void
): Promise<number> {
  const [command, network, ...rest] = argv;
  try {
    if (command === 'status') {
      const status = await service.sharedStatus();
      for (const [id, set] of Object.entries(status)) {
        out(`${id}: ${set ? 'set' : 'not set'}`);
      }
      return 0;
    }

    if (command === 'set' && network) {
      if (rest.some((a) => /secret/i.test(a))) {
        out('The app secret is read from stdin only, never from an argument.');
        return 2;
      }
      const clientId = flag(rest, '--client-id');
      const configId = flag(rest, '--config-id');
      if (!clientId || !configId || clientId.startsWith('--') || configId.startsWith('--')) {
        out(USAGE);
        return 2;
      }
      const secret = (await readSecret()).split(/\r?\n/)[0].trim();
      await service.setSharedAppKeys(network, {
        clientId,
        clientSecret: secret,
        configId,
      });
      out(`${network}: set`);
      return 0;
    }

    if (command === 'unset' && network) {
      const removed = await service.unsetSharedAppKeys(network);
      out(`${network}: ${removed ? 'removed' : 'was not set'}`);
      return 0;
    }

    out(USAGE);
    return 2;
  } catch (err) {
    // a known refusal says why (its text never holds a value); anything else
    // only by its kind, since a driver error can quote what it was given
    if (err instanceof SharedAppKeysError) {
      out(`Refused: ${err.message}`);
      return 1;
    }
    out(`Failed (${(err as any)?.code || (err as any)?.name || 'error'}).`);
    return 1;
  }
}
