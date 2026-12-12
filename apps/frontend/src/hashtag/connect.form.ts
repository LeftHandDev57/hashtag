// haSHtag: a channel connected with a form (Bluesky's handle and password,
// the browser extension's cookies) used to travel to the connect page as
// base64 in the address (`?code=...`). That put the password in the browser
// history and in any access log on the way. The form now goes through this
// tab's storage: the address carries only `code=stored` and the one-time
// state, and the connect page reads the form back for that state only.

export const CONNECT_FORM = 'hashtag-connect-form';
export const STORED = 'stored';

// keep the form for the connect page; the base64 is what the provider's
// authenticate() decodes, the same as before
export const keepConnectForm = (state: string, form: unknown) => {
  sessionStorage.setItem(
    CONNECT_FORM,
    JSON.stringify({
      state,
      code: Buffer.from(JSON.stringify(form)).toString('base64'),
    })
  );
};

// the address of the connect page: no form in it
export const connectFormUrl = (
  identifier: string,
  state: string,
  extra = ''
) => `/integrations/social/${identifier}?state=${encodeURIComponent(state)}&code=${STORED}${extra}`;

// the stored form, only for the state it was kept for ('' otherwise)
export const readConnectForm = (state: string): string => {
  try {
    const kept = JSON.parse(sessionStorage.getItem(CONNECT_FORM) || 'null');
    return kept && kept.state === state && typeof kept.code === 'string'
      ? kept.code
      : '';
  } catch {
    return '';
  }
};

export const dropConnectForm = () => {
  try {
    sessionStorage.removeItem(CONNECT_FORM);
  } catch {}
};
