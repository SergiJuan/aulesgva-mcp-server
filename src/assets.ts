import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(here, '..', 'assets');

/** Read a bundled asset; returns undefined when it is missing (e.g. a trimmed-down install). */
export function readAsset(name: string): Buffer | undefined {
  try {
    return readFileSync(path.join(assetsDir, name));
  } catch {
    return undefined;
  }
}

/** The server icon (the project logo) as MCP `icons` entries, embedded as data URIs. */
export function serverIcons() {
  const icons = [64, 128].flatMap((size) => {
    const png = readAsset(`icon-${size}.png`);
    return png
      ? [
          {
            src: `data:image/png;base64,${png.toString('base64')}`,
            mimeType: 'image/png',
            sizes: [`${size}x${size}`],
          },
        ]
      : [];
  });
  return icons.length ? icons : undefined;
}
