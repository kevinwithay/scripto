/**
 * Concept visuals are stored inside the project JSON so they sync and travel
 * with backups. That means each one must stay small: generated images are
 * scaled down to a compact JPEG data URL before saving.
 */

export interface ConceptImageOptions {
  /** Longest edge in pixels for the first attempt. */
  maxEdge?: number;
  /** Maximum length of the returned data URL string. */
  maxChars?: number;
  /** JPEG qualities tried at each size, best first. */
  qualities?: number[];
}

export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const w = Math.max(1, Math.round(width || 1));
  const h = Math.max(1, Math.round(height || 1));
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

export function dataUrlSizeChars(dataUrl: string): number {
  return dataUrl.length;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The generated image could not be read.'));
    img.src = src;
  });
}

/**
 * Scale and re-encode a generated image as a compact JPEG data URL. Tries
 * progressively smaller sizes and lower qualities until it fits the budget.
 */
export async function compressConceptVisual(dataUrl: string, options: ConceptImageOptions = {}): Promise<string> {
  const { maxEdge = 520, maxChars = 48_000, qualities = [0.7, 0.6, 0.5, 0.4, 0.32] } = options;
  const img = await loadImage(dataUrl);
  const sourceW = img.naturalWidth || img.width;
  const sourceH = img.naturalHeight || img.height;
  if (!sourceW || !sourceH) throw new Error('The generated image had no size.');

  let edge = maxEdge;
  let last = '';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { width, height } = fitWithin(sourceW, sourceH, edge);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not prepare the concept visual for saving.');
    ctx.fillStyle = '#171512';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);
    for (const quality of qualities) {
      const out = canvas.toDataURL('image/jpeg', quality);
      last = out;
      if (out.startsWith('data:image/jpeg') && out.length <= maxChars) return out;
    }
    edge = Math.round(edge * 0.78);
  }
  if (last.startsWith('data:image/jpeg')) return last;
  throw new Error('Could not encode the concept visual.');
}
