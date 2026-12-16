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
  let touchSeq = 0, epoch;
  let features = legacyInput;
  let seq = 0;
  let pending;
  let closed = false;
  let helloTimer;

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

  function close() {
    if (closed) return;
    closed = true;
    debug?.close();
    clearTimeout(helloTimer);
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
        clearTimeout(helloTimer);
        debug?.receive(msg);
        if (Number.isSafeInteger(msg.epoch)) epoch = msg.epoch;
        const maxBytes = Math.min(768, msg.maxBytes);
        publish({
          keys: msg.keys === true,
          nativeTouch: msg.nativeTouch === true && msg.maxContacts >= 1,
          text: msg.text === true && Number.isInteger(maxBytes) && maxBytes >= 4,
          maxBytes, epoch,
        });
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
        // Keep the first injection failure visible. Later in-flight updates
        // can only report that the rejected contact no longer exists.
        if (!features.nativeTouch) return true;
        debug?.receive(msg);
        publish({ ...features, nativeTouch: false }, 'Native touch rejected. Reconnect to retry.');
      } else if (msg.type === 'TextResult') {
        if (pending && msg.seq === seq) finish(msg.ok === true ? null : 'Send failed. Check for partial text.');
      } else return false;
      return true;
    },
    contact(event) {
      if (closed || (!features.nativeTouch && event.action !== 'cancel')) return false;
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
