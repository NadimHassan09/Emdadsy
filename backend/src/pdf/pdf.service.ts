import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Handlebars from 'handlebars';
import type { Browser, Page, PuppeteerNode } from 'puppeteer';

import { DocLang } from './i18n';

// puppeteer (v23+) ships as ESM only. Under a CommonJS build a plain
// `import puppeteer from 'puppeteer'` compiles to `require('puppeteer')`, which
// throws ERR_REQUIRE_ESM on Node runtimes that don't allow require(esm).
// This native dynamic import is built via `Function` so TypeScript will not
// down-level it to require(), keeping it ESM-safe on every Node version.
// eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func
const importPuppeteer = new Function('return import("puppeteer")') as () => Promise<{
  default: PuppeteerNode;
}>;

/** Prefer an explicit path; otherwise use a system Chrome so a polluted
 *  PUPPETEER_CACHE_DIR (e.g. Cursor sandbox) cannot break PDF generation. */
export function resolveChromeExecutable(): string | undefined {
  const fromEnv = process.env.PUPPETEER_EXECUTABLE_PATH?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  for (const candidate of [
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

export type RenderableTemplate = 'grn' | 'dn' | 'final_contract' | 'invoice' | 'api_docs';

export interface RenderFooter {
  lang: DocLang;
  dir: 'ltr' | 'rtl';
  companyLine: string;
  generatedBy: string;
  confidential: string;
  pageWord: string;
  ofWord: string;
}

/**
 * Reusable PDF rendering engine.
 *
 * - Compiles Handlebars HTML templates (layout + grn/dn) once at startup.
 * - Embeds the Cairo font (Arabic + Latin) and logo as data URIs so the
 *   rendered PDF is fully self-contained and reproducible (no network).
 * - Renders A4 portrait, print-ready PDFs through a single shared Chromium.
 */
@Injectable()
export class PdfService implements OnModuleDestroy {
  private readonly logger = new Logger(PdfService.name);
  private browser: Browser | null = null;
  private browserPromise: Promise<Browser> | null = null;
  private puppeteerMod: PuppeteerNode | null = null;

  private readonly assetsDir = join(__dirname, 'assets');
  private readonly templatesDir = join(__dirname, 'templates');
  private readonly stylesDir = join(__dirname, 'styles');

  private readonly css = readFileSync(join(this.stylesDir, 'pdf.css'), 'utf8');
  private readonly fontFace = this.buildFontFace();
  private readonly logoDataUri = this.buildLogoDataUri();

  private readonly layoutTpl = Handlebars.compile(
    readFileSync(join(this.templatesDir, 'layout.html'), 'utf8'),
  );
  private readonly contentTpl: Record<RenderableTemplate, HandlebarsTemplateDelegate> = {
    grn: Handlebars.compile(readFileSync(join(this.templatesDir, 'grn.html'), 'utf8')),
    dn: Handlebars.compile(readFileSync(join(this.templatesDir, 'dn.html'), 'utf8')),
    final_contract: Handlebars.compile(
      readFileSync(join(this.templatesDir, 'final-contract.html'), 'utf8'),
    ),
    invoice: Handlebars.compile(readFileSync(join(this.templatesDir, 'invoice.html'), 'utf8')),
    api_docs: Handlebars.compile(readFileSync(join(this.templatesDir, 'api-docs.html'), 'utf8')),
  };

  /** Cairo variable font covers both Arabic and Latin glyphs across all weights. */
  private buildFontFace(): string {
    try {
      const ttf = readFileSync(join(this.assetsDir, 'fonts', 'Cairo.ttf'));
      const b64 = ttf.toString('base64');
      return `@font-face{font-family:'Cairo';font-style:normal;font-weight:100 900;font-display:swap;src:url(data:font/ttf;base64,${b64}) format('truetype');}`;
    } catch (err) {
      this.logger.warn(`Cairo font asset missing — falling back to system fonts: ${String(err)}`);
      return '';
    }
  }

  private buildLogoDataUri(): string {
    try {
      const png = readFileSync(join(this.assetsDir, 'logo.png'));
      return `data:image/png;base64,${png.toString('base64')}`;
    } catch (err) {
      this.logger.warn(`Logo asset missing: ${String(err)}`);
      return '';
    }
  }

  get logo(): string {
    return this.logoDataUri;
  }

  get fontFaceCss(): string {
    return this.fontFace;
  }

  private async loadPuppeteer(): Promise<PuppeteerNode> {
    if (!this.puppeteerMod) {
      const mod = await importPuppeteer();
      this.puppeteerMod = mod.default ?? (mod as unknown as PuppeteerNode);
    }
    return this.puppeteerMod;
  }

  private async getBrowser(): Promise<Browser> {
    if (this.browser?.connected) return this.browser;
    // A dead browser keeps the old launch promise. Drop it or every later
    // render reuses the closed connection and fails immediately.
    if (!this.browserPromise || (this.browser && !this.browser.connected)) {
      this.browser = null;
      this.browserPromise = this.launchBrowser();
    }
    const browser = await this.browserPromise;
    if (browser.connected) return browser;
    this.browser = null;
    this.browserPromise = this.launchBrowser();
    return this.browserPromise;
  }

  private launchBrowser(): Promise<Browser> {
    return (async () => {
      const pptr = await this.loadPuppeteer();
      const executablePath = resolveChromeExecutable();
      if (executablePath) {
        this.logger.log(`PDF Chromium executable: ${executablePath}`);
      } else {
        this.logger.warn(
          'No system Chrome found; falling back to Puppeteer-managed browser cache',
        );
      }
      const browser = await pptr.launch({
        headless: true,
        executablePath,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--font-render-hinting=none',
        ],
      });
      browser.once('disconnected', () => {
        if (this.browser === browser) {
          this.logger.warn('PDF Chromium disconnected; the next render will relaunch it');
          this.browser = null;
          this.browserPromise = null;
        }
      });
      this.browser = browser;
      return browser;
    })().catch((err) => {
      this.browser = null;
      this.browserPromise = null;
      throw err;
    });
  }

  private isConnectionClosed(err: unknown): boolean {
    const name = err instanceof Error ? err.name : '';
    const message = err instanceof Error ? err.message : String(err);
    return (
      name === 'ConnectionClosedError' ||
      name === 'TargetCloseError' ||
      /Connection closed/i.test(message) ||
      /Target closed/i.test(message)
    );
  }

  /** Open a page, run the render, and relaunch Chromium once if it has died. */
  private async withPage<T>(work: (page: Page) => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      const browser = await this.getBrowser();
      let page: Page | undefined;
      try {
        page = await browser.newPage();
        return await work(page);
      } catch (err) {
        lastError = err;
        if (attempt === 0 && this.isConnectionClosed(err)) {
          this.logger.warn('PDF Chromium connection closed; relaunching and retrying once');
          if (this.browser === browser) {
            this.browser = null;
            this.browserPromise = null;
          }
          await browser.close().catch(() => undefined);
          continue;
        }
        throw err;
      } finally {
        await page?.close().catch(() => undefined);
      }
    }
    throw lastError;
  }

  /** Render a document template + context into an A4 PDF buffer. */
  async render(
    template: RenderableTemplate,
    context: Record<string, unknown>,
    footer: RenderFooter,
  ): Promise<Buffer> {
    const content = this.contentTpl[template](context);
    const html = this.layoutTpl({
      ...context,
      styles: this.css,
      fontFace: this.fontFace,
      content,
    });

    return this.withPage(async (page) => {
      await page.setContent(html, { waitUntil: 'load' });
      // Ensure embedded webfonts are ready before painting to avoid tofu glyphs.
      await page.evaluateHandle('document.fonts.ready');
      const pdf = await page.pdf({
        format: 'A4',
        printBackground: true,
        preferCSSPageSize: false,
        displayHeaderFooter: true,
        headerTemplate: '<span></span>',
        footerTemplate: this.footerTemplate(footer),
        margin: { top: '12mm', bottom: '18mm', left: '10mm', right: '10mm' },
      });
      return Buffer.from(pdf);
    });
  }

  /** Render a standalone HTML document into a PDF buffer. */
  async renderHtml(
    html: string,
    options?: {
      format?: 'A4' | 'A5' | 'A6';
      width?: string;
      height?: string;
      landscape?: boolean;
      margin?: { top?: string; bottom?: string; left?: string; right?: string };
      preferCSSPageSize?: boolean;
      footerTemplate?: string;
    },
  ): Promise<Buffer> {
    return this.withPage(async (page) => {
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluateHandle('document.fonts.ready').catch(() => undefined);
      // A document may fit itself to its pages once the fonts are in (e.g. waybills, owner 2026-12-13).
      await page.evaluate('window.__beforePrint && window.__beforePrint()').catch(() => undefined);
      const pdfOptions: Record<string, unknown> = {
        landscape: options?.landscape || false,
        printBackground: true,
        preferCSSPageSize: options?.preferCSSPageSize ?? true,
        margin: options?.margin || { top: '8mm', bottom: '8mm', left: '8mm', right: '8mm' },
      };
      if (options?.footerTemplate) {
        pdfOptions.displayHeaderFooter = true;
        pdfOptions.headerTemplate = '<div></div>';
        pdfOptions.footerTemplate = options.footerTemplate;
      }

      if (options?.width && options?.height) {
        pdfOptions.width = options.width;
        pdfOptions.height = options.height;
      } else {
        pdfOptions.format = options?.format || 'A4';
      }

      const pdf = await page.pdf(pdfOptions as Parameters<typeof page.pdf>[0]);
      return Buffer.from(pdf);
    });
  }

  /** Puppeteer header/footer templates are isolated documents — inline styles required here. */
  private footerTemplate(f: RenderFooter): string {
    return `
      <div style="width:100%;font-family:'Cairo',Arial,sans-serif;font-size:7px;color:#555555;
                  padding:0 10mm;direction:${f.dir};box-sizing:border-box;">
        <div style="border-top:1px solid #cccccc;padding-top:3px;display:flex;
                    justify-content:space-between;align-items:center;gap:8px;">
          <div style="text-align:start;line-height:1.4;">
            <div style="color:#08452c;font-weight:600;">${this.escape(f.companyLine)}</div>
            <div>${this.escape(f.generatedBy)}</div>
          </div>
          <div style="text-align:end;line-height:1.4;white-space:nowrap;">
            <div style="font-weight:600;">${this.escape(f.confidential)}</div>
            <div>${this.escape(f.pageWord)} <span class="pageNumber"></span> ${this.escape(
              f.ofWord,
            )} <span class="totalPages"></span></div>
          </div>
        </div>
      </div>`;
  }

  private escape(s: string): string {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  async onModuleDestroy(): Promise<void> {
    if (this.browser) {
      await this.browser.close().catch(() => undefined);
      this.browser = null;
      this.browserPromise = null;
    }
  }
}
