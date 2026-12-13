import { PrismaClient } from '@prisma/client';
import { ProviderCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/provider.credential.repository';
import { SharedProviderCredentialRepository } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/shared.provider.credential.repository';
import { ProviderCredentialService } from '@gitroom/nestjs-libraries/database/prisma/provider-credentials/provider.credential.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/services/encryption.service';
import { runSharedAppKeys } from './shared.app.keys';

// haSHtag: entry for the shared app keys command (see shared.app.keys.ts).
//   docker exec -i hashtag-postiz node apps/backend/dist/apps/backend/src/hashtag/shared.app.keys.main.js status
// Only the database and the encryption key: no Nest app, no queues, no routes.

const readStdin = async () => {
  if (process.stdin.isTTY) {
    // a terminal would show what is typed: pipe the secret in instead
    return '';
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
};

async function main() {
  const prisma = new PrismaClient();
  const encryption = new EncryptionService();
  let code = 1;
  try {
    await encryption.onModuleInit();
    const service = new ProviderCredentialService(
      new ProviderCredentialRepository({ model: prisma } as any),
      encryption,
      new SharedProviderCredentialRepository({ model: prisma } as any)
    );
    code = await runSharedAppKeys(process.argv.slice(2), readStdin, service, (l) =>
      process.stdout.write(l + '\n')
    );
  } catch (err) {
    process.stdout.write(
      `Failed (${(err as any)?.code || (err as any)?.name || 'error'}).\n`
    );
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
  process.exit(code);
}

main();
