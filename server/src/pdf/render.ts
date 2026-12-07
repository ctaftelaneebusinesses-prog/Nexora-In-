import type { Response } from 'express';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import puppeteer, { Browser, PDFOptions } from 'puppeteer';

const require = createRequire(import.meta.url);

function face(family: string, pkg: string, file: string, weight: number, style = 'normal', range = '') {
  const data = readFileSync(require.resolve(`@fontsource/${pkg}/files/${file}`)).toString('base64');
  return `@font-face{font-family:'${family}';font-weight:${weight};font-style:${style};${range ? `unicode-range:${range};` : ''}src:url(data:font/woff2;base64,${data}) format('woff2')}`;
}

const LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122';
const LATIN_EXT = 'U+0100-02BA,U+1E00-1EFF,U+20A0-20CF';
const TELUGU = 'U+0951-0952,U+0964-0965,U+0C00-0C7F,U+1CDA,U+200C-200D,U+25CC';

let fontCss = '';
export function fonts() {
  fontCss ||= [
    ...[400, 700].flatMap((w) =>
      ['normal', 'italic'].flatMap((s) => [
        face('Courier Prime', 'courier-prime', `courier-prime-latin-${w}-${s}.woff2`, w, s, LATIN),
        face('Courier Prime', 'courier-prime', `courier-prime-latin-ext-${w}-${s}.woff2`, w, s, LATIN_EXT),
      ]),
    ),
    ...[400, 600, 700].map((w) => face('Inter', 'inter', `inter-latin-${w}-normal.woff2`, w, 'normal', LATIN)),
    face('Inter', 'inter', 'inter-latin-ext-400-normal.woff2', 400, 'normal', LATIN_EXT),
    ...[400, 700].map((w) => face('Noto Sans Telugu', 'noto-sans-telugu', `noto-sans-telugu-telugu-${w}-normal.woff2`, w, 'normal', TELUGU)),
  ].join('');
  return fontCss;
}

let browser: Promise<Browser> | null = null;

function launch() {
  browser ??= puppeteer
    .launch({
      headless: true,
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
      // Hosted Linux servers often cannot start the Chrome sandbox; pages here only ever load our own inline HTML.
      args: process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : [],
    })
    .then((b) => {
      b.on('disconnected', () => (browser = null));
      return b;
    })
    .catch((err) => {
      browser = null;
      throw err;
    });
  return browser;
}

export async function closeBrowser() {
  if (browser) await (await browser).close();
}

export async function htmlToPdf(body: string, css: string, options: PDFOptions = {}): Promise<Buffer> {
  const page = await (await launch()).newPage();
  try {
    // Documents are self-contained: block every network request so user content cannot make the server fetch anything.
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request', (r) => (r.url().startsWith('data:') || r.url() === 'about:blank' ? r.continue() : r.abort()));
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${fonts()}${css}</style></head><body>${body}</body></html>`, {
      waitUntil: 'load',
      timeout: 60_000,
    });
    return Buffer.from(await page.pdf({ printBackground: true, preferCSSPageSize: !options.format, timeout: 60_000, ...options }));
  } finally {
    await page.close();
  }
}

export function sendDownload(res: Response, filename: string, data: Buffer) {
  const types: Record<string, string> = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    fountain: 'text/plain; charset=utf-8',
    csv: 'text/csv; charset=utf-8',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
  res.attachment(filename);
  res.type(types[filename.split('.').pop()!] ?? 'application/octet-stream');
  res.send(data);
}
