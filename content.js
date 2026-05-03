(() => {
  const invertedCache = new Map();
  const invertedInflight = new Map();
  let debounceTimer = null;

  function resolveIconUrl(href) {
    try {
      return new URL(href, document.baseURI).href;
    } catch {
      return null;
    }
  }

  /**
   * @param {string} imageUrl
   * @returns {Promise<string>} data:image/png;base64,...
   */
  async function invertedDataUrlFor(imageUrl) {
    const cached = invertedCache.get(imageUrl);
    if (cached) {
      return cached;
    }

    const pending = invertedInflight.get(imageUrl);
    if (pending) {
      return pending;
    }

    const promise = (async () => {
      const response = await fetch(imageUrl, { credentials: 'same-origin' });
      if (!response.ok) {
        throw new Error(`fetch ${response.status}`);
      }
      const blob = await response.blob();
      const bitmap = await createImageBitmap(blob);

      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        bitmap.close();
        throw new Error('no 2d context');
      }

      ctx.filter = 'invert(1)';
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();

      const dataUrl = canvas.toDataURL('image/png');
      invertedCache.set(imageUrl, dataUrl);
      return dataUrl;
    })();

    invertedInflight.set(imageUrl, promise);
    try {
      return await promise;
    } finally {
      invertedInflight.delete(imageUrl);
    }
  }

  async function applyInvertedFavicons() {
    const links = document.querySelectorAll('link[rel*="icon"]');
    const tasks = [];

    for (const link of links) {
      const raw = link.getAttribute('href');
      if (!raw || raw.startsWith('data:')) {
        continue;
      }

      const resolved = resolveIconUrl(raw);
      if (!resolved) {
        continue;
      }

      tasks.push(
        invertedDataUrlFor(resolved).then(
          (dataUrl) => {
            link.href = dataUrl;
          },
          () => {
            /* non-raster or blocked: skip this link */
          },
        ),
      );
    }

    await Promise.all(tasks);
  }

  function scheduleApply() {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      applyInvertedFavicons();
    }, 120);
  }

  applyInvertedFavicons();

  const head = document.head;
  if (head) {
    const observer = new MutationObserver(scheduleApply);
    observer.observe(head, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['href', 'rel'],
    });
  }
})();
