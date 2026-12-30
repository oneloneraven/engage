// Shows Engage's notifications and opens their pages. It stores nothing and never answers a request, so a page always
// comes from Engage, and an ended session leads to signing in.
self.addEventListener("push", event => {
  const { id, title, body, path } = event.data.json();
  const options = { body, icon: "/marks/e-180.png", tag: `engage-${id}`, data: { path } };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const page = new URL(event.notification.data.path, self.location.origin);
  if (page.origin === self.location.origin) event.waitUntil(self.clients.openWindow(page.href));
});
