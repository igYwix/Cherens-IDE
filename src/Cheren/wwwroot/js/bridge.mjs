// Page <-> C# (Host/Bridge.cs). call() returns a promise; on() receives pushed events.

let seq = 0;
const waits = new Map();
const handlers = new Map();

function receive(raw) {
  let m;
  try { m = JSON.parse(raw); } catch { return; }
  if (m.id && waits.has(m.id)) {
    const w = waits.get(m.id);
    waits.delete(m.id);
    if (m.ok) w.resolve(m.r);
    else w.reject(Object.assign(new Error(m.err?.msg || 'error'), m.err || {}));
  } else if (m.ev) {
    for (const fn of handlers.get(m.ev) || []) {
      try { fn(m.data); } catch (e) { console.error(e); }
    }
  }
}

if (window.external?.receiveMessage) window.external.receiveMessage(receive);

export function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    waits.set(id, { resolve, reject });
    try { window.external.sendMessage(JSON.stringify({ id, m: method, p: params })); }
    catch (e) { waits.delete(id); reject(e); }
  });
}

export function on(event, fn) {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event).add(fn);
  return () => handlers.get(event).delete(fn);
}
