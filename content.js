(() => {
  /** Console output and collapsed groups per favicon pass. */
  class Log {
    static debug = false;
    static prefix = '[Dark Favicon]';

    static log(...args) {
      if (this.debug) {
        console.log(this.prefix, ...args);
      }
    }

    static logWarn(...args) {
      if (this.debug) {
        console.warn(this.prefix, ...args);
      }
    }

    /** One group per pass; nested per-URL groups break with parallel fetches (shared console stack). */
    static beginPassGroup(reason) {
      if (this.debug) {
        console.groupCollapsed(`${this.prefix} Pass (${reason}) · ${location.pathname}`);
      }
    }

    static endPassGroup() {
      if (this.debug) {
        console.groupEnd();
      }
    }
  }

  /** Sampled luminance on a canvas; decides whether the glyph is dark enough to invert. */
  class DarkHeuristic {
    /** Luminance threshold (BT.709, 0–255): sampled pixels below this count as “dark”. */
    static DARK_LUM_MAX = 130;

    /** Invert only if at least this fraction of opaque samples are dark (0–1). */
    static DARK_FRACTION_MIN = 0.52;

    /** Need this many non-transparent samples or we skip inverting (unknown / too sparse). */
    static MIN_OPAQUE_SAMPLES = 12;

    /** Downscale longest icon side to this for analysis (speed; favicon detail isn’t critical). */
    static ANALYSIS_MAX_SIDE = 64;

    /** Sample every Nth pixel along x and y when scoring darkness (larger = faster, coarser). */
    static SAMPLE_STRIDE = 2;

    /**
     * @param {HTMLCanvasElement} sourceCanvas
     * @returns {{ shouldInvert: boolean; darkRatio: number; opaqueSamples: number }}
     */
    static analyze(sourceCanvas) {
      const { width: sw, height: sh } = sourceCanvas;
      if (!sw || !sh) {
        return { shouldInvert: false, darkRatio: 0, opaqueSamples: 0 };
      }

      const maxSide = this.ANALYSIS_MAX_SIDE;
      const scale = Math.min(1, maxSide / Math.max(sw, sh));
      const w = Math.max(1, Math.round(sw * scale));
      const h = Math.max(1, Math.round(sh * scale));

      const small = document.createElement('canvas');
      small.width = w;
      small.height = h;
      const sctx = small.getContext('2d', { willReadFrequently: true });
      if (!sctx) {
        return { shouldInvert: false, darkRatio: 0, opaqueSamples: 0 };
      }
      sctx.drawImage(sourceCanvas, 0, 0, w, h);

      const { data } = sctx.getImageData(0, 0, w, h);
      let opaque = 0;
      let dark = 0;

      for (let y = 0; y < h; y += this.SAMPLE_STRIDE) {
        for (let x = 0; x < w; x += this.SAMPLE_STRIDE) {
          const i = (y * w + x) * 4;
          const a = data[i + 3];
          if (a < 10) {
            continue;
          }
          opaque++;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          if (lum < this.DARK_LUM_MAX) {
            dark++;
          }
        }
      }

      if (opaque < this.MIN_OPAQUE_SAMPLES) {
        Log.log('luminance: too few opaque samples; not inverting', { opaque });
        return { shouldInvert: false, darkRatio: 0, opaqueSamples: opaque };
      }

      const darkRatio = dark / opaque;
      const shouldInvert = darkRatio >= this.DARK_FRACTION_MIN;
      Log.log('luminance', {
        darkRatio: Math.round(darkRatio * 1000) / 1000,
        opaqueSamples: opaque,
        shouldInvert,
      });
      return { shouldInvert, darkRatio, opaqueSamples: opaque };
    }
  }

  /** Fetch blob → decode → dark check → optional invert to PNG data URL. */
  class ImagePipeline {
    /**
     * Maximum luminance (BT.709, 0–255) for a pixel to be considered dark enough to invert.
     * Pixels brighter than this are already visible on dark backgrounds.
     */
    static INVERT_LUM_MAX = 100;

    /**
     * Maximum chroma (max(R,G,B) − min(R,G,B), 0–255) for a pixel to be treated as
     * achromatic (gray/black). Pixels with higher chroma are colorful and are brightened instead.
     */
    static INVERT_CHROMA_MAX = 40;

    /**
     * BT.709 luminance ceiling (0–255) for colorful (high-chroma) pixels to receive brightening.
     * Colorful pixels above this are already visible on dark backgrounds.
     */
    static COLORFUL_BRIGHTEN_LUM_MAX = 110;

    /**
     * HSL lightness floor (0–1) applied to dark colorful pixels after brightening.
     * Dark red (L≈0.2) will be lifted to this lightness while keeping its hue and saturation.
     */
    static COLORFUL_MIN_LIGHTNESS = 0.42;

    static svgUrlToPngSibling(imageUrl) {
      return imageUrl.replace(/\.svg(?=$|[?#])/i, '.png');
    }

    /**
     * Decode raster (and many SVG) blobs for canvas; createImageBitmap often fails on some SVGs.
     * @param {Blob} blob
     * @returns {Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D) => void; dispose: () => void }>}
     */
    static async decodeBlobForCanvas(blob) {
      try {
        const bitmap = await createImageBitmap(blob);
        Log.log('bitmap', { width: bitmap.width, height: bitmap.height });
        return {
          width: bitmap.width,
          height: bitmap.height,
          draw: (ctx) => {
            ctx.drawImage(bitmap, 0, 0);
          },
          dispose: () => {
            bitmap.close();
          },
        };
      } catch (err) {
        Log.log(
          'createImageBitmap failed; trying HTMLImageElement',
          err instanceof Error ? err.message : err,
        );
        const url = URL.createObjectURL(blob);
        const img = new Image();
        try {
          await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = () => reject(new Error('Image.onerror'));
            img.src = url;
          });
          if (img.decode) {
            try {
              await img.decode();
            } catch {
              /* ignore */
            }
          }
        } finally {
          URL.revokeObjectURL(url);
        }
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        if (!width || !height) {
          throw new Error('decoded image has zero size');
        }
        Log.log('HTMLImageElement', { width, height });
        return {
          width,
          height,
          draw: (ctx) => {
            ctx.drawImage(img, 0, 0);
          },
          dispose: () => {},
        };
      }
    }

    /**
     * Inverts only if sampled opaque pixels are mostly dark. Otherwise returns null (leave link as-is).
     * @param {Blob} blob
     * @returns {Promise<string | null>}
     */
    static async blobToInvertedPngIfDark(blob) {
      const decoded = await this.decodeBlobForCanvas(blob);
      const canvas = document.createElement('canvas');
      canvas.width = decoded.width;
      canvas.height = decoded.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        decoded.dispose();
        throw new Error('no 2d context');
      }
      ctx.filter = 'none';
      decoded.draw(ctx);
      decoded.dispose();

      const { shouldInvert } = DarkHeuristic.analyze(canvas);
      if (!shouldInvert) {
        return null;
      }

      this.smartInvertPixels(ctx, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/png');
      Log.log('inverted data URL length', dataUrl.length);
      return dataUrl;
    }

    /**
     * Per-pixel smart invert:
     *   - Achromatic dark pixels (low chroma + low lum): full RGB invert → near-white.
     *   - Colorful dark pixels (high chroma + low lum): HSL lightness is lifted to
     *     COLORFUL_MIN_LIGHTNESS, preserving hue and saturation (dark red → brighter red).
     *   - Everything else: left untouched.
     * @param {CanvasRenderingContext2D} ctx
     * @param {number} width
     * @param {number} height
     */
    static smartInvertPixels(ctx, width, height) {
      const imageData = ctx.getImageData(0, 0, width, height);
      const { data } = imageData;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 10) {
          continue;
        }
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;

        if (chroma < this.INVERT_CHROMA_MAX) {
          // Achromatic (grayish): invert if dark.
          if (lum < this.INVERT_LUM_MAX) {
            data[i] = 255 - r;
            data[i + 1] = 255 - g;
            data[i + 2] = 255 - b;
          }
        } else if (lum < this.COLORFUL_BRIGHTEN_LUM_MAX) {
          // Colorful but dark: lift lightness while keeping hue and saturation.
          const [h, s, l] = this.rgbToHsl(r, g, b);
          if (l < this.COLORFUL_MIN_LIGHTNESS) {
            const [nr, ng, nb] = this.hslToRgb(h, s, this.COLORFUL_MIN_LIGHTNESS);
            data[i] = nr;
            data[i + 1] = ng;
            data[i + 2] = nb;
          }
        }
      }
      ctx.putImageData(imageData, 0, 0);
    }

    /**
     * @param {number} r 0–255
     * @param {number} g 0–255
     * @param {number} b 0–255
     * @returns {[number, number, number]} [h 0–1, s 0–1, l 0–1]
     */
    static rgbToHsl(r, g, b) {
      const rf = r / 255;
      const gf = g / 255;
      const bf = b / 255;
      const max = Math.max(rf, gf, bf);
      const min = Math.min(rf, gf, bf);
      const l = (max + min) / 2;
      if (max === min) {
        return [0, 0, l];
      }
      const d = max - min;
      const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      let h;
      if (max === rf) {
        h = (gf - bf) / d + (gf < bf ? 6 : 0);
      } else if (max === gf) {
        h = (bf - rf) / d + 2;
      } else {
        h = (rf - gf) / d + 4;
      }
      return [h / 6, s, l];
    }

    /**
     * @param {number} h 0–1
     * @param {number} s 0–1
     * @param {number} l 0–1
     * @returns {[number, number, number]} [r, g, b] 0–255
     */
    static hslToRgb(h, s, l) {
      if (s === 0) {
        const v = Math.round(l * 255);
        return [v, v, v];
      }
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      const hue2rgb = (t) => {
        const tt = ((t % 1) + 1) % 1;
        if (tt < 1 / 6) return p + (q - p) * 6 * tt;
        if (tt < 1 / 2) return q;
        if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
        return p;
      };
      return [
        Math.round(hue2rgb(h + 1 / 3) * 255),
        Math.round(hue2rgb(h) * 255),
        Math.round(hue2rgb(h - 1 / 3) * 255),
      ];
    }
  }

  /** Per-tab cache, URL resolution, DOM apply, and MutationObserver lifecycle. */
  class FaviconProcessor {
    /** Treat as “skip replace” in cache (not a valid data URL). */
    static CACHE_SKIP = Symbol('skip');

    /** @type {Map<string, string | symbol>} */
    _cache = new Map();
    /** @type {Map<string, Promise<string | null>>} */
    _inflight = new Map();
    /** @type {ReturnType<typeof setTimeout> | null} */
    _debounceTimer = null;

    static resolveIconUrl(href) {
      try {
        return new URL(href, document.baseURI).href;
      } catch {
        return null;
      }
    }

    /**
     * @param {MutationRecord[]} records
     * @returns {boolean}
     */
    static mutationTouchesIconLinks(records) {
      /** @param {Node} node */
      const subtreeHasIconLink = (node) => {
        if (!(node instanceof Element)) {
          return false;
        }
        if (node.matches('link[rel*="icon"]')) {
          return true;
        }
        return !!node.querySelector('link[rel*="icon"]');
      };

      for (const record of records) {
        if (record.type === 'childList') {
          for (const n of record.addedNodes) {
            if (subtreeHasIconLink(n)) {
              return true;
            }
          }
          for (const n of record.removedNodes) {
            if (subtreeHasIconLink(n)) {
              return true;
            }
          }
        } else if (record.type === 'attributes') {
          const { target } = record;
          if (target instanceof Element && target.matches('link[rel*="icon"]')) {
            return true;
          }
        }
      }
      return false;
    }

    /**
     * @param {string} imageUrl
     * @returns {Promise<string | null>}
     */
    async processedDataUrlFor(imageUrl) {
      if (this._cache.has(imageUrl)) {
        const cached = this._cache.get(imageUrl);
        Log.log('cache hit', imageUrl.slice(0, 80) + (imageUrl.length > 80 ? '…' : ''));
        return cached === FaviconProcessor.CACHE_SKIP ? null : /** @type {string} */ (cached);
      }

      const pending = this._inflight.get(imageUrl);
      if (pending) {
        Log.log('await in-flight fetch', imageUrl.slice(0, 80) + (imageUrl.length > 80 ? '…' : ''));
        return pending;
      }

      const promise = (async () => {
        const storeResult = (result) => {
          if (result != null) {
            this._cache.set(imageUrl, result);
          } else {
            this._cache.set(imageUrl, FaviconProcessor.CACHE_SKIP);
          }
        };

        const fetchAndProcess = async (url) => {
          Log.log('fetch', url);
          const response = await fetch(url, { credentials: 'same-origin' });
          if (!response.ok) {
            throw new Error(`fetch ${response.status} ${response.statusText}`);
          }
          const blob = await response.blob();
          Log.log('blob', { type: blob.type, size: blob.size });
          return ImagePipeline.blobToInvertedPngIfDark(blob);
        };

        try {
          const result = await fetchAndProcess(imageUrl);
          storeResult(result);
          return result;
        } catch (firstErr) {
          const pngUrl = ImagePipeline.svgUrlToPngSibling(imageUrl);
          if (pngUrl === imageUrl) {
            throw firstErr;
          }
          const errMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
          if (!errMsg.includes('404')) {
            throw firstErr;
          }
          Log.log('primary failed; trying PNG sibling', { imageUrl, pngUrl, firstErr });
          try {
            const result = await fetchAndProcess(pngUrl);
            storeResult(result);
            return result;
          } catch {
            throw firstErr;
          }
        }
      })();

      this._inflight.set(imageUrl, promise);
      try {
        return await promise;
      } finally {
        this._inflight.delete(imageUrl);
      }
    }

    /**
     * @param {'initial' | 'dom-change'} reason
     */
    async applyFavicons(reason) {
      Log.beginPassGroup(reason);
      try {
        const links = document.querySelectorAll('link[rel*="icon"]');
        Log.log('link count', links.length);

        const tasks = [];

        for (const link of links) {
          const rel = link.getAttribute('rel');
          const raw = link.getAttribute('href');
          if (!raw) {
            Log.log('skip link (no href)', { rel });
            continue;
          }
          if (raw.startsWith('data:')) {
            Log.log('skip link (already data:)', { rel, hrefPreview: raw.slice(0, 48) + '…' });
            continue;
          }

          const resolved = FaviconProcessor.resolveIconUrl(raw);
          if (!resolved) {
            Log.logWarn('skip link (bad href)', { rel, raw });
            continue;
          }

          Log.log('queue process', { rel, raw, resolved });

          tasks.push(
            this.processedDataUrlFor(resolved).then(
              (dataUrl) => {
                if (dataUrl == null) {
                  Log.log('skip set (icon not dark enough or no change)', {
                    rel,
                    resolved: resolved.slice(0, 60),
                  });
                  return;
                }
                link.href = dataUrl;
                Log.log('set link.href', {
                  rel,
                  from: resolved.slice(0, 60) + (resolved.length > 60 ? '…' : ''),
                });
              },
              (err) => {
                Log.logWarn('process failed', {
                  rel,
                  resolved,
                  message: err instanceof Error ? err.message : String(err),
                  err,
                });
              },
            ),
          );
        }

        if (tasks.length === 0) {
          Log.log('no icon links to process');
        }

        await Promise.all(tasks);
        Log.log('done');
      } finally {
        Log.endPassGroup();
      }
    }

    /** @private */
    _scheduleApply() {
      if (this._debounceTimer !== null) {
        clearTimeout(this._debounceTimer);
      }
      this._debounceTimer = setTimeout(() => {
        this._debounceTimer = null;
        void this.applyFavicons('dom-change');
      }, 120);
    }

    start() {
      Log.log('content script loaded', { href: location.href, origin: location.origin });

      void this.applyFavicons('initial');

      const head = document.head;
      if (head) {
        Log.log('MutationObserver attached to document.head');
        const observer = new MutationObserver((records) => {
          if (!FaviconProcessor.mutationTouchesIconLinks(records)) {
            return;
          }
          this._scheduleApply();
        });
        observer.observe(head, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['href', 'rel'],
        });
      } else {
        Log.logWarn('document.head missing — observer not attached');
      }
    }
  }

  function main() {
    new FaviconProcessor().start();
  }

  main();
})();
