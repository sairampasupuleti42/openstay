import { chromium } from '@playwright/test';

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const baseUrl = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:3000';
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});

try {
  const page = await browser.newPage();
  const errors = [];
  const safeUrl = (raw) => {
    try {
      const url = new URL(raw);
      return `${url.origin}${url.pathname}`;
    } catch {
      return '<invalid-url>';
    }
  };

  page.on('pageerror', (error) => errors.push({ type: 'pageerror', message: error.message }));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push({ type: 'console', message: message.text() });
  });
  page.on('requestfailed', (request) => {
    errors.push({
      type: 'requestfailed',
      url: safeUrl(request.url()),
      message: request.failure()?.errorText ?? 'request failed',
    });
  });
  page.on('response', (response) => {
    if (response.status() >= 400) {
      errors.push({
        type: 'http',
        status: response.status(),
        url: safeUrl(response.url()),
      });
    }
  });

  const response = await page.goto(`${baseUrl}/auth/login`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  });
  const heading = page.getByRole('heading', { name: 'Sign in to Openstay' });
  const googleButton = page.getByRole('button', { name: 'Continue with Google' });
  await heading.waitFor({ state: 'visible' });
  await googleButton.waitFor({ state: 'visible' });
  await page.waitForTimeout(1_000);

  console.log(JSON.stringify({
    status: response?.status(),
    title: await page.title(),
    url: page.url(),
    errors,
  }, null, 2));

  if (!response?.ok() || errors.length > 0) process.exitCode = 1;
} finally {
  await browser.close();
}
