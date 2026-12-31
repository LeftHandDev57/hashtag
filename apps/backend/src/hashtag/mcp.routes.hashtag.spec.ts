// haSHtag: the image's nginx has to send the MCP sign-in addresses to the
// backend. They are built without /api, so upstream's config let them reach the
// frontend, which redirected them to the login page.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const conf = readFileSync(
  resolve(import.meta.dirname, '../../../../var/docker/nginx.conf'),
  'utf8'
);
const location = conf.match(/location ~ (\S*mcp-oauth\S*) \{/);
const route = new RegExp(location![1]);

describe('nginx: MCP sign-in addresses', () => {
  it.each([
    '/mcp-oauth',
    '/mcp-oauth-chatgpt',
    '/mcp-oauth-claude',
    '/mcp-oauth-dynamic',
    '/.well-known/oauth-protected-resource/mcp-oauth-dynamic',
    '/.well-known/oauth-authorization-server/mcp-oauth-dynamic',
    '/.well-known/openid-configuration/mcp-oauth-chatgpt',
  ])('sends %s to the backend', (path) => {
    expect(route.test(path)).toBe(true);
  });

  it.each([
    '/oauth/authorize',
    '/auth/login',
    '/launches',
    '/mcp-oauthx',
    '/.well-known/assetlinks.json',
    '/api/mcp',
    '/uploads/mcp-oauth',
  ])('leaves %s alone', (path) => {
    expect(route.test(path)).toBe(false);
  });
});
