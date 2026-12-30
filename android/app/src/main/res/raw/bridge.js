// Hands the page's saves to the app, which adds the sign-in. The app answers reads by itself, so those stay as they are.
(() => {
  const app = window.engageApp;
  const read = window.fetch.bind(window);
  const waiting = new Map();
  let last = 0;

  app.onmessage = ({ data }) => {
    const { id, status, type, body, phone } = JSON.parse(data);
    const { answer, fail } = waiting.get(id);
    waiting.delete(id);
    if (phone) return answer(phone);
    if (!status) return fail(new TypeError("Failed to fetch"));
    const empty = [204, 205, 304].includes(status);
    answer(new Response(empty ? null : body, { status, headers: { "Content-Type": type } }));
  };

  const ask = question =>
    new Promise((answer, fail) => {
      const id = ++last;
      waiting.set(id, { answer, fail });
      app.postMessage(JSON.stringify({ id, ...question }));
    });

  window.engagePhone = {
    read: () => ask({ phone: "read" }),
    turnOn: () => ask({ phone: "on" }),
    turnOff: () => ask({ phone: "off" }),
  };

  window.fetch = (resource, options = {}) => {
    const method = (options.method ?? "GET").toUpperCase();
    if (method === "GET") return read(resource, options);
    const { pathname, search, origin } = new URL(resource, location.href);
    if (origin !== location.origin) return Promise.reject(new TypeError("Failed to fetch"));
    return ask({ method, path: pathname + search, body: options.body ?? null });
  };
})();
