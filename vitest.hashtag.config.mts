import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

// haSHtag's own tests (pnpm run test:hashtag): the *.hashtag.spec.ts files
// next to the code they cover. Nothing in them reaches a database, Redis or a
// network: Prisma, Redis and fetch are replaced by fakes.
const root = (path: string) => resolve(import.meta.dirname, path);

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@gitroom\/backend\/(.*)$/, replacement: root('apps/backend/src/$1') },
      { find: /^@gitroom\/nestjs-libraries\/(.*)$/, replacement: root('libraries/nestjs-libraries/src/$1') },
      { find: /^@gitroom\/helpers\/(.*)$/, replacement: root('libraries/helpers/src/$1') },
      { find: /^@gitroom\/react\/(.*)$/, replacement: root('libraries/react-shared-libraries/src/$1') },
      { find: /^@gitroom\/plugins\/(.*)$/, replacement: root('libraries/plugins/src/$1') },
      { find: /^@gitroom\/orchestrator\/(.*)$/, replacement: root('apps/orchestrator/src/$1') },
    ],
  },
  test: {
    include: ['apps/**/*.hashtag.spec.ts', 'libraries/**/*.hashtag.spec.ts'],
    environment: 'node',
    setupFiles: [root('vitest.hashtag.setup.ts')],
    testTimeout: 20000,
  },
});
