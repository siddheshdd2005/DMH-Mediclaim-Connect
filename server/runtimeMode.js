import fs from 'node:fs';

const liveModeFile = new URL('../.dmh-deploy/live-messaging', import.meta.url);
const liveMode = process.env.DMH_LIVE_MESSAGING;
// Only the deployed installation carries this marker. Local builds default to preview.
export const liveMessagingEnabled = liveMode === '1' || (liveMode === undefined && fs.existsSync(liveModeFile));
export const localPreviewMessage = 'Live WhatsApp and Outlook operations are disabled in the local preview.';

export function isolatePreviewNetwork(port) {
  if (liveMessagingEnabled) return;

  const fetchLocal = globalThis.fetch.bind(globalThis);
  const origin = `http://127.0.0.1:${port}`;
  globalThis.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== origin || !url.pathname.startsWith('/api/')) {
      throw new Error(localPreviewMessage);
    }
    return fetchLocal(input, { ...options, redirect: 'error' });
  };
}
