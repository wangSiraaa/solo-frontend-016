// Server-side PDF rendering through Chromium.
//
// Every rendered document is one badge per page, page size set from the layout
// via @page. We make the browser wait for fonts before printing so the vendored
// CJK font is always embedded.
import { chromium } from 'playwright';
import { chromiumLaunchOptions, repoRoot } from './browserEnv.js';

let browserPromise = null;

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = chromium.launch(chromiumLaunchOptions());
  }
  return browserPromise;
}

export async function closeBrowser() {
  if (browserPromise) {
    const b = await browserPromise;
    await b.close();
    browserPromise = null;
  }
}

async function renderPdf(html, widthMm, heightMm) {
  const browser = await getBrowser();
  const context = await browser.newContext({
    // deviceScaleFactor does not affect PDF; margins are handled by @page.
  });
  const page = await context.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load' });
    // Ensure the vendored fonts are decoded before we print.
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(60);
    const pdf = await page.pdf({
      preferCSSPageSize: true,
      width: `${widthMm}mm`,
      height: `${heightMm}mm`,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
      printBackground: true,
      displayHeaderFooter: false,
      scale: 1,
    });
    return Buffer.from(pdf);
  } finally {
    await context.close();
  }
}

// Render a full batch PDF and return the buffer plus timing info.
export async function renderBatchPdf(html, widthMm, heightMm) {
  const start = performance.now();
  const buf = await renderPdf(html, widthMm, heightMm);
  const elapsedMs = performance.now() - start;
  return { buffer: buf, elapsedMs };
}

export async function renderSinglePdf(html, widthMm, heightMm) {
  return renderPdf(html, widthMm, heightMm);
}

export { repoRoot };
