// Reproducible Chromium environment for this sandbox.
//
// The runtime has no system-installed Chromium libraries and no CJK fonts.
// Both are vendored in the repo:
//   - vendor/chromelibs          shared objects required by chrome-headless-shell
//   - assets/fonts               Noto Sans SC (regular + bold)
//
// We expose the libs through LD_LIBRARY_PATH on the child process and point
// fontconfig at the vendored fonts so rendering does not depend on the machine
// having any fonts installed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '..', '..');

function findChromiumBinary() {
  // Prefer an explicitly provided binary, then Playwright's cache.
  if (process.env.CHROMIUM_BIN && fs.existsSync(process.env.CHROMIUM_BIN)) {
    return process.env.CHROMIUM_BIN;
  }
  const cache = path.join(
    process.env.HOME || '',
    '.cache',
    'ms-playwright',
  );
  if (!fs.existsSync(cache)) return null;
  for (const entry of fs.readdirSync(cache)) {
    if (!entry.startsWith('chromium_headless_shell-')) continue;
    const dir = path.join(cache, entry);
    for (const sub of fs.readdirSync(dir)) {
      const bin = path.join(dir, sub, 'chrome-headless-shell');
      if (fs.existsSync(bin)) return bin;
    }
  }
  return null;
}

let cachedFontConfPath = null;
function ensureFontConfig(dataDir) {
  if (cachedFontConfPath) return cachedFontConfPath;
  const fontDir = path.join(repoRoot, 'assets', 'fonts');
  const cacheDir = path.join(dataDir, 'fontcache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const conf = `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <dir>${fontDir}</dir>
  <dir>/usr/share/fonts</dir>
  <cachedir>${cacheDir}</cachedir>
  <include ignore_missing="yes">/etc/fonts/conf.d</include>
</fontconfig>
`;
  const out = path.join(dataDir, 'fonts.conf');
  fs.writeFileSync(out, conf);
  cachedFontConfPath = out;
  return out;
}

// Environment passed to every Chromium child process.
export function chromiumEnv(dataDir = path.join(repoRoot, 'data')) {
  const libs = path.join(repoRoot, 'vendor', 'chromelibs');
  const fontConf = ensureFontConfig(dataDir);
  const prev = process.env.LD_LIBRARY_PATH;
  return {
    ...process.env,
    LD_LIBRARY_PATH: prev ? `${libs}:${prev}` : libs,
    FONTCONFIG_FILE: fontConf,
  };
}

// Launch options for Playwright. Includes an explicit executablePath because the
// defult lookup can pick the wrong variant in this environment.
export function chromiumLaunchOptions(dataDir) {
  const opts = {
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
    env: chromiumEnv(dataDir),
  };
  const bin = findChromiumBinary();
  if (bin) opts.executablePath = bin;
  return opts;
}

export { findChromiumBinary };
