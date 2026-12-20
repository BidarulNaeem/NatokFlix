const activeCountdowns = new Map();

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function buildCountdownCopy(language, remaining) {
  if (language === 'bn') {
    return {
      title: `⏳ বিজ্ঞাপন চলছে: ${remaining} সেকেন্ড বাকি`,
      body: 'যোগফল ক্যাপচা পেতে বিজ্ঞাপনের পেজেই অবস্থান করুন...',
    };
  }
  if (language === 'hi') {
    return {
      title: `⏳ विज्ञापन चल रहा है: ${remaining} सेकंड बाकी`,
      body: 'जोड़ कैप्चा पाने के लिए विज्ञापन पेज पर बने रहें...',
    };
  }
  return {
    title: `⏳ Ad Countdown: ${remaining}s remaining`,
    body: 'Stay on the ad page until the timer finishes...',
  };
}

function buildCompletionCopy(language) {
  if (language === 'bn') {
    return {
      title: '✓ ২৫ সেকেন্ড শেষ! ক্যাপচা পূরণ করুন',
      body: 'এখানে ট্যাপ করে ফিরে যান এবং যোগফল ক্যাপচা পূরণ করে ভিডিও দেখুন।',
    };
  }
  if (language === 'hi') {
    return {
      title: '✓ 25 सेकंड पूरे! कैप्चा भरें',
      body: 'यहाँ टैप करके वापस जाएं और जोड़ कैप्चा भरकर वीडियो देखें।',
    };
  }
  return {
    title: '✓ 25s Complete! Solve Captcha',
    body: 'Tap here to return and solve the sum captcha to unlock your video.',
  };
}

function clearCountdownEntry(tag) {
  const existing = activeCountdowns.get(tag);
  if (!existing) return;
  if (existing.intervalId) {
    clearInterval(existing.intervalId);
  }
  if (typeof existing.resolve === 'function') {
    existing.resolve();
  }
  activeCountdowns.delete(tag);
}

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  const episodeId = typeof data.episodeId === 'string' && data.episodeId ? data.episodeId : 'default';
  const tag = `natokflix-ad-countdown-${episodeId}`;

  if (data.type === 'CANCEL_AD_COUNTDOWN') {
    clearCountdownEntry(tag);
    event.waitUntil(
      self.registration
        .getNotifications({ tag })
        .then((notifications) => {
          notifications.forEach((n) => n.close());
        })
        .catch(() => {}),
    );
    return;
  }

  if (data.type === 'START_AD_COUNTDOWN') {
    clearCountdownEntry(tag);

    const durationSeconds =
      typeof data.durationSeconds === 'number' && data.durationSeconds > 0
        ? Math.min(60, Math.round(data.durationSeconds))
        : 25;
    const language = typeof data.language === 'string' ? data.language : 'en';
    const endAt = Date.now() + durationSeconds * 1000;

    const taskPromise = new Promise((resolve) => {
      let lastShownRemaining = -1;

      const tick = (isInitial) => {
        const msLeft = endAt - Date.now();
        const remaining = Math.max(0, Math.ceil(msLeft / 1000));

        if (remaining <= 0) {
          clearCountdownEntry(tag);
          const doneCopy = buildCompletionCopy(language);
          void self.registration
            .showNotification(doneCopy.title, {
              body: doneCopy.body,
              tag,
              renotify: true,
              silent: false,
              requireInteraction: true,
              vibrate: [200, 100, 200],
            })
            .catch(() => {})
            .finally(() => resolve());
          return;
        }

        if (remaining === lastShownRemaining) return;
        lastShownRemaining = remaining;

        const copy = buildCountdownCopy(language, remaining);
        void self.registration
          .showNotification(copy.title, {
            body: copy.body,
            tag,
            renotify: isInitial,
            silent: !isInitial,
            requireInteraction: false,
          })
          .catch(() => {});
      };

      const intervalId = setInterval(() => tick(false), 500);
      activeCountdowns.set(tag, { intervalId, resolve });
      tick(true);
    });

    event.waitUntil(taskPromise);
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow('/');
        }
        return undefined;
      })
      .catch(() => {}),
  );
});
