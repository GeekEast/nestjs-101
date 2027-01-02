import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

// Start at the actual click, excluding Playwright's scrolling and actionability waits.
// The page number can advance while the previous rows are still visible.
async function turn(page, label, expected, body) {
  const button = page.locator('.care-inbox').getByRole('button', { name: label, exact: true });
  await button.evaluate((element, first) => {
    window.turn = new Promise((resolve) => {
      element.addEventListener(
        'click',
        () => {
          performance.clearResourceTimings();
          const start = performance.now();
          const timer = setTimeout(() => {
            observer.disconnect();
            resolve(null);
          }, 12000);
          const observer = new MutationObserver(() => {
            const list = document.querySelector('.care-list[aria-busy="false"]');
            if (list?.querySelector('button > strong')?.textContent !== first) return;
            observer.disconnect();
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                clearTimeout(timer);
                const end = performance.now();
                const reads = performance
                  .getEntriesByType('resource')
                  .filter(
                    (r) =>
                      r.startTime >= start && r.name.endsWith('/api/continuity/board/search'),
                  );
                resolve(
                  reads.length === 1
                    ? { elapsed: end - start, afterResponse: end - reads[0].responseEnd }
                    : null,
                );
              }),
            );
          });
          observer.observe(document.querySelector('.care-inbox'), {
            childList: true,
            subtree: true,
            attributes: true,
            characterData: true,
          });
        },
        { once: true, capture: true },
      );
    });
  }, expected[0]);
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/continuity/board/search') &&
        r.request().method() === 'POST' &&
        r.request().postDataJSON().after === body.after,
    ),
    button.click(),
  ]);
  assert.equal(response.status(), 200);
  assert.deepEqual(response.request().postDataJSON(), body);
  const duration = await page.evaluate(() => window.turn);
  assert.notEqual(duration, null, 'Expected a settled inbox and exactly one board request');
  const rows = page.locator('.care-list > button');
  assert.equal(await rows.count(), expected.length);
  assert.deepEqual(await rows.locator('strong').allTextContents(), expected);
  return duration;
}

export async function openPortal({ app, cleanups, config }) {
  const gateway = await preview({
    root: 'apps/web',
    configFile: false,
    envDir: false,
    build: { outDir: 'clinician-dist' },
    preview: {
      host: '127.0.0.1',
      port: 0,
      proxy: { '/api/': { target: await app.getUrl(), rewrite: (p) => p.slice(4) } },
    },
  });
  cleanups.push(() => gateway.close());
  const baseURL = 'http://127.0.0.1:' + gateway.httpServer.address().port;
  const browser = await chromium.launch({ chromiumSandbox: true });
  cleanups.push(() => browser.close());
  return {
    version: browser.version(),
    async exercise({ viewport, total, titles, search, after, measure }) {
      const context = await browser.newContext({ baseURL, viewport });
      try {
        const login = await context.request.post('/api/auth/session', {
          headers: { 'x-careflow-portal': 'clinician' },
          data: { handle: 'doctor', password: config.passwords.doctor },
        });
        assert.equal(login.status(), 201);
        const page = await context.newPage();
        await page.goto('/clinician?clinic=north&view=inbox');
        await page.getByText('Page 1 · ' + total + ' items', { exact: true }).waitFor();
        const first = titles.slice(0, search.limit);
        const second = titles.slice(search.limit);
        const times = await measure(async () => {
          const next = await turn(page, 'Next', second, { ...search, after });
          const previous = await turn(page, 'Previous', first, search);
          return {
            nextMs: next.elapsed,
            previousMs: previous.elapsed,
            nextAfterResponseMs: next.afterResponse,
            previousAfterResponseMs: previous.afterResponse,
          };
        });
        return { viewport, ...times, rows: await page.locator('.care-list > button').count() };
      } finally {
        await context.close();
      }
    },
  };
}
