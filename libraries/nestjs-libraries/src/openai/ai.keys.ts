import { HttpException } from '@nestjs/common';

// haSHtag: AI is off unless the workspace has its own OpenAI key. These are
// the pieces every AI client shares.

// Always OpenAI itself: no base URL from a workspace (a server-side request to
// an address of its choosing) and none from the environment
export const OPENAI_BASE_URL = 'https://api.openai.com/v1';

export const AI_OFF_MESSAGE =
  'AI is off for this workspace. An admin can turn it on with an OpenAI key in Settings > AI.';

export class AiNotConfigured extends HttpException {
  constructor() {
    super(AI_OFF_MESSAGE, 400);
  }
}

// OpenAI quotes part of a key in some errors ("Incorrect API key provided:
// sk-proj-****abcd"). Nothing of a key may reach a log or a response.
const KEY_PATTERN = /\bsk-[A-Za-z0-9_\-*.]{3,}/g;
export const scrubAiKeys = (text: string) => text.replace(KEY_PATTERN, 'sk-[redacted]');

// The fetch every AI client uses: an error answer is scrubbed before the SDK
// turns it into an error message, so no caller has to remember to
export const scrubbingFetch = async (
  input: any,
  init?: any
): Promise<Response> => {
  const response = await fetch(input, init);
  if (response.ok) {
    return response;
  }
  const body = scrubAiKeys(await response.text());
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
