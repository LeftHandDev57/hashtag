import { defineConfig, type Plugin } from 'vitest/config';
import { resolve } from 'node:path';
import { transform } from '@swc/core';

// haSHtag's own tests (pnpm run test:hashtag): the *.hashtag.spec.ts files
// next to the code they cover. Nothing in them reaches a database, Redis or a
// network: Prisma, Redis and fetch are replaced by fakes.
const root = (path: string) => resolve(import.meta.dirname, path);

// Nest's dependency injection needs the decorator metadata (design:paramtypes)
// that the default TypeScript transform drops: compile the project's .ts with
// SWC (already a dependency) the way `nest build` keeps it
const swcDecorators = (): Plugin => ({
  name: 'hashtag-swc-decorators',
  enforce: 'pre',
  async transform(code, id) {
    if (!/\.ts$/.test(id) || id.includes('/node_modules/')) {
      return null;
    }
    const output = await transform(code, {
      filename: id,
      sourceMaps: true,
      jsc: {
        target: 'es2022',
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
        keepClassNames: true,
      },
    });
    return { code: output.code, map: output.map };
  },
});

export default defineConfig({
  plugins: [swcDecorators()],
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
