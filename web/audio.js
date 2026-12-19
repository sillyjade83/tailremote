import { api } from './api.js';

const preference = 'tailremote.followHostMute';

// One preference per viewer origin across display switches. Legacy hosts
// don't report the capability and must receive their original offer.
export function audioOptions(host) {
  if (host?.supportsFollowHostMute !== true) return {};
  let followHostMute = true;
  try { followHostMute = localStorage.getItem(preference) !== '0'; } catch {}
  return { followHostMute };
}

export async function setFollowHostMute(session, value, getCurrent) {
  if (!session?.id || typeof session.followHostMute !== 'boolean' || typeof value !== 'boolean' ||
      session.mutePending) throw new Error('Audio setting unavailable');
  try {
    session.mutePending = api('/api/sessions/' + encodeURIComponent(session.id) + '/audio-mute', 'POST', {
      followHostMute: value,
    });
    await session.mutePending;
    if (getCurrent() !== session) return;
    session.followHostMute = value;
    try { localStorage.setItem(preference, value ? '1' : '0'); } catch {}
  } finally {
    session.mutePending = null;
  }
}
