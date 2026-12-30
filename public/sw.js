// Notifications only. Nothing is cached, so the app never shows stale business data.
self.addEventListener("push", (event) => {
  let data = { title: "RIGEL", body: "Open the app for details." };
  try { data = { ...data, ...event.data.json() }; } catch { /* keep the default */ }
  event.waitUntil(self.registration.showNotification(data.title, { body: data.body, icon: "/icon.svg", tag: data.body }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window" }).then((open) => (open[0] ? open[0].focus() : self.clients.openWindow("/"))));
});
