// One instance per reliable, ordered WebRTC "input" channel. Legacy hosts
// ignore InputHello and keep accepting their original mouse and key frames.
export const legacyInput = { keys: true, nativeTouch: false, text: false };

export function* textChunks(value, limit) {
  const encoder = new TextEncoder();
  let chunk = '', bytes = 0;
  for (const character of value.replace(/\r\n?/g, '\n')) {
    const size = encoder.encode(character).length;
    if (bytes + size > limit) {
      yield chunk;
      chunk = '';
      bytes = 0;
    }
    bytes += size;
    chunk += character;
  }
  if (chunk) yield chunk;
}

export function inputProtocol(channel, onChange, debug) {
  let touchSeq = 0, epoch, capabilityEpoch;
  let features = legacyInput;
  let seq = 0;
  let pending;
  let closed = false;
  let helloTimer, recoveryTimer;
  let recovery, attempts = [];

  function publish(next, error) {
    features = next;
    if (error) console.warn('[input]', error);
    onChange(features, error);
  }

  function send(message) {
    if (closed || channel.readyState !== 'open') return false;
    try {
      channel.send(JSON.stringify({ ...message, v: 2 }));
      return true;
    } catch {
      return false;
    }
  }

  function finish(error) {
    if (!pending) return;
    clearTimeout(pending.timer);
    const { resolve, reject } = pending;
    pending = null;
    if (error) reject(new Error(error));
    else resolve();
  }

  // A new hello is an ordered barrier after CANCEL, never a replay of the tap.
  // Bound both a burst of rejected gestures and retries of a single reset.
  function retryTouch(failure) {
    clearTimeout(recoveryTimer);
    const now = Date.now();
    attempts = attempts.filter(time => now - time < 5000);
    if (attempts.length >= 3 || recovery.count >= 3) {
      recovery.paused = true;
      publish(features, 'Native touch rejected (' + recovery.reason + ', ' + failure + '). Retry in 5 seconds.');
      return;
    }
    recoveryTimer = setTimeout(requestReset, 250 * recovery.count);
  }

  function requestReset() {
    attempts.push(Date.now());
    recovery.count++;
    if (!send({ type: 'InputHello', recoverTouch: true, touchDebug: debug ? true : undefined })) {
      retryTouch('channel unavailable');
      return;
    }
    recoveryTimer = setTimeout(() => retryTouch('reset timeout'), 1500);
  }

  function close() {
    if (closed) return;
    closed = true;
    debug?.close();
    clearTimeout(helloTimer);
    clearTimeout(recoveryTimer);
    finish('Disconnected. Delivery uncertain.');
  }

  return {
    open() {
      if (closed) return;
      helloTimer = setTimeout(() => publish(legacyInput, 'Legacy host. Native touch and Send Text unavailable.'), 1500);
      debug?.reset();
      send({ type: 'InputHello', touchDebug: debug ? true : undefined });
    },
    close,
    receive(msg) {
      if (closed || msg?.v !== 2) return false;
      if (msg.type === 'InputCapabilities') {
        // A geometry notification can overtake the desktop notification
        // from the maintenance thread. Never roll either generation back.
        const versioned = Number.isSafeInteger(msg.epoch);
        const desktop = versioned && (msg.desktopChanged === true ||
          ['secure-desktop', 'desktop-unavailable', 'mouse-unavailable'].includes(msg.touchReason));
        if (versioned && msg.epoch < (desktop ? capabilityEpoch : epoch)) return true;
        clearTimeout(helloTimer);
        if (desktop) {
          clearTimeout(recoveryTimer);
          recovery = null;
          attempts = [];
        }
        if (versioned) capabilityEpoch = msg.epoch;
        if (recovery) {
          clearTimeout(recoveryTimer);
          debug?.receive(msg);
          if (msg.nativeTouch !== true || !(msg.maxContacts >= 1) ||
              !Number.isSafeInteger(msg.epoch) || msg.epoch <= recovery.epoch) {
            if (!recovery.paused) retryTouch('reset Win32 ' + (Number(msg.touchError) || 0));
            return true;
          }
          recovery = null;
          epoch = msg.epoch;
          // A touch reset must never re-enable an uncertain text channel.
          publish({ ...features, nativeTouch: true, touchReason: undefined, epoch });
          return true;
        }
        debug?.receive(msg);
        const nextEpoch = versioned ? Math.max(epoch ?? 0, msg.epoch) : epoch;
        const maxBytes = Math.min(768, msg.maxBytes);
        publish({
          keys: msg.keys === true,
          nativeTouch: msg.nativeTouch === true && msg.maxContacts >= 1,
          text: msg.text === true && Number.isInteger(maxBytes) && maxBytes >= 4 && !(desktop && seq && !features.text),
          ...(versioned && msg.touchReason ? { touchReason: msg.touchReason } : {}),
          maxBytes, epoch: nextEpoch,
        });
        epoch = nextEpoch;
        // A transient failure to initialize on Default can be retried by
        // the next deliberate tap. Never poll or retry on Winlogon.
        if (desktop && !features.nativeTouch && ['access-denied', 'unavailable'].includes(msg.touchReason)) {
          recovery = { epoch, paused: true, count: 0, reason: msg.touchReason };
        }
      } else if (msg.type === 'TouchGeometry') {
        if (Number.isSafeInteger(msg.epoch) && msg.epoch > (epoch ?? 0)) {
          debug?.receive(msg);
          // Finish the old gesture with the old epoch. The host has already
          // cancelled it, and will ignore any remaining old frames.
          publish({ ...features, epoch: msg.epoch });
          epoch = msg.epoch;
        }
      } else if (msg.type === 'TouchResult') {
        debug?.receive(msg);
      } else if (msg.type === 'TouchError') {
        if (!features.nativeTouch || (msg.epoch != null && msg.epoch !== epoch)) return true;
        debug?.receive(msg);
        const reason = ['down', 'update', 'up', 'cancel', 'protocol', 'contact', 'coordinates', 'unavailable', 'access-denied']
          .includes(msg.error) ? msg.error : 'unknown';
        recovery = { epoch: epoch ?? 0, count: 0, reason: reason + ' Win32 ' + (Number(msg.win32) || 0) };
        // setCapabilities synchronously clears the heartbeat, queued motion
        // and active gesture, sending CANCEL under the original epoch.
        publish({ ...features, nativeTouch: false });
        retryTouch('retry limit');
      } else if (msg.type === 'TextResult') {
        if (pending && msg.seq === seq) finish(msg.ok === true ? null : 'Send failed. Check for partial text.');
      } else return false;
      return true;
    },
    securePointer({ action, x, y, button, secureEpoch }) {
      // Keep even cleanup UPs bound to the desktop where DOWN originated.
      return send({ type: 'SecurePointer', action, x, y, button, epoch: secureEpoch });
    },
    contact(event) {
      if (closed) return false;
      if (recovery?.paused && event.action === 'down' && (!attempts.length || Date.now() - attempts.at(-1) >= 5000)) {
        recovery.paused = false;
        recovery.count = 0;
        retryTouch('retry limit');
      }
      if (!features.nativeTouch && event.action !== 'cancel') return false;
      if (send({ ...event, type: 'TouchInput', epoch, seq: debug ? ++touchSeq : undefined })) {
        debug?.sent(event);
        return true;
      }
      publish({ ...features, nativeTouch: false }, 'Touch connection lost.');
      return false;
    },
    async sendText(value) {
      if (!features.text || pending || !value) throw new Error('Send Text unavailable.');
      // A Unicode-mode match in this range is an unpaired surrogate.
      if (/[\uD800-\uDFFF]/u.test(value)) throw new Error('Invalid Unicode text.');
      for (const text of textChunks(value, features.maxBytes)) {
        if (!features.text || closed) throw new Error('Send interrupted. Check for partial text.');
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            finish('No acknowledgment. Check for partial text.');
            publish({ ...features, text: false }, 'Text delivery uncertain. Reconnect to retry.');
          }, 5000);
          pending = { resolve, reject, timer };
          if (!send({ type: 'TextInput', seq: ++seq, text })) {
            finish('Disconnected. Check for partial text.');
            publish({ ...features, text: false }, 'Send Text disconnected.');
          }
        });
      }
    },
  };
}
