// Visitor and funnel counts in PostHog. Send step names only, never file names, places or routes.
const PROJECT_TOKEN = 'phc_xBX46a9PrSsM2eowQcD2TzHvrpRJmTkfdxtCADgfnX8X'; // public by design
const API_HOST = 'https://eu.i.posthog.com';

const isLocal = ['localhost', '127.0.0.1'].includes(globalThis.location?.hostname);

// The vendored build is posthog-js 1.467.13 `module.slim.no-external`: no session replay, no remote scripts.
const client = isLocal
  ? null
  : import('./vendor/posthog.mjs')
      .then(({ default: posthog }) =>
        posthog.init(PROJECT_TOKEN, {
          api_host: API_HOST,
          defaults: '2026-08-30',
          cookieless_mode: 'always',
          person_profiles: 'never',
          autocapture: false, // clicked text can contain place names
          advanced_disable_flags: true,
        })
      )
      .catch(() => null); // offline or blocked

export function track(event, properties) {
  client?.then((posthog) => posthog?.capture(event, properties)).catch(() => {});
}
