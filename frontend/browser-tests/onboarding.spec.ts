import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { LESSONS } from '../src/features/lecture/lessons';
import { LESSON_GUIDES } from '../src/features/lecture/lessonGuides';
import { enableLessonGuides } from './helpers/lessonGuides';

const ASK = 'Do you want to see page guides?';

test.describe('the question about guides', () => {
  test('no guide opens by itself: it asks once, and No keeps them closed', async ({ page }) => {
    await page.goto('/lecture/gcd');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading')).toHaveText(ASK);
    await expect(dialog.getByRole('button', { name: 'Show me how' })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);
    await dialog.getByLabel('No, don’t show them').check();
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(dialog).not.toBeVisible();
    for (const path of ['/lecture/gcd', '/lecture/rsa', '/lecture/messages']) {
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
      await expect(dialog).not.toBeVisible();
    }
    // the button in the top bar still opens the guide
    await page.getByRole('button', { name: 'Page guide', exact: true }).click();
    await expect(dialog).toContainText(LESSON_GUIDES['/lecture/messages'].purpose);
    await expect(dialog.getByLabel('Show guides automatically on new pages')).not.toBeChecked();
  });

  test('Yes opens this guide now and each other guide once', async ({ page }) => {
    await page.goto('/lecture/gcd');
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Yes, show me the guides').check();
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(dialog).toContainText(LESSON_GUIDES['/lecture/gcd'].purpose);
    await dialog.getByRole('button', { name: 'Skip for now' }).click();
    await page.goto('/lecture/inverse');
    await expect(dialog).toContainText(LESSON_GUIDES['/lecture/inverse'].purpose);
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(page.locator('h1')).toBeVisible();
    await expect(dialog).not.toBeVisible();
  });

  test('closing the question counts as No and it is not asked again', async ({ page }) => {
    await page.goto('/lecture/gcd');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.goto('/lecture/inverse');
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.getByRole('dialog')).not.toBeVisible();
  });

  test('with storage blocked it is asked once per visit', async ({ page }) => {
    await page.addInitScript(() => {
      for (const name of ['getItem', 'setItem'] as const) {
        const real = Storage.prototype[name] as (...args: string[]) => string | null;
        Storage.prototype[name] = function (this: Storage, ...args: string[]) {
          if (args[0].startsWith('rsa-lab-guide.')) throw new Error('Blocked');
          return real.apply(this, args);
        } as never;
      }
    });
    await page.goto('/lecture/gcd');
    await page.getByLabel('No, don’t show them').check();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('link', { name: /Next lesson/ }).click();
    await expect(page).toHaveURL(/inverse/);
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await page.getByRole('button', { name: 'Page guide', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });
});

test.describe('guides, after answering yes', () => {
  test.beforeEach(({ context }) => enableLessonGuides(context));

  test('all lessons introduce themselves and spotlight their actual controls', async ({ page }) => {
    test.setTimeout(120000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    for (const lesson of LESSONS) {
      await page.goto(lesson.path);
      const guide = page.getByRole('dialog');
      await expect(guide).toBeVisible();
      await expect(guide.getByRole('heading')).toHaveText(lesson.title);
      await expect(guide).toContainText(LESSON_GUIDES[lesson.path].purpose);
      await guide.getByRole('button', { name: 'Show me how' }).click();
      for (const [index, step] of LESSON_GUIDES[lesson.path].steps.entries()) {
        await expect(guide.getByRole('heading')).toHaveText(step.title);
        await expect(guide.locator('.guide-spot'), `${lesson.path}: ${step.target}`).toBeVisible();
        const bounds = await guide.locator('.guide-spot').boundingBox();
        expect(bounds!.width).toBeGreaterThan(0);
        expect(bounds!.height).toBeGreaterThan(0);
        await expect(guide.getByText('This control is not shown', { exact: false })).toHaveCount(0);
        await guide
          .getByRole('button', {
            name:
              index === LESSON_GUIDES[lesson.path].steps.length - 1 ? 'Finish & explore' : 'Next →',
            exact: true,
          })
          .click();
      }
      await expect(guide).not.toBeVisible();
      await expect(page.getByRole('button', { name: 'Page guide', exact: true })).toBeFocused();
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    }
    expect(errors).toEqual([]);
  });

  test('skip, return visits, per-lesson opt-out and replay preserve calculations', async ({
    page,
  }) => {
    await page.goto('/lecture/gcd');
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await page.locator('[data-guide="next"]').click();
    await expect(page.locator('table tbody tr')).toHaveCount(2);
    await page.getByRole('button', { name: 'Page guide', exact: true }).click();
    await page.getByRole('button', { name: 'Show me how' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Next →', exact: true }).click();
    await page.getByRole('button', { name: 'Try the highlighted Next step' }).click();
    await expect(page.locator('table tbody tr')).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).not.toBeVisible();
    // a guide opens by itself only once
    await page.reload();
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    // the box turns automatic guides off for new pages, and on again
    await page.getByRole('button', { name: 'Page guide', exact: true }).click();
    const box = page.getByLabel('Show guides automatically on new pages');
    await expect(box).toBeChecked();
    await box.uncheck();
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await page.goto('/lecture/inverse');
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await page.getByRole('button', { name: 'Page guide', exact: true }).click();
    await box.check();
    await page.keyboard.press('Escape');
    await page.goto('/lecture/power');
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  for (const width of [375, 1440])
    for (const theme of ['light', 'dark']) {
      test(`tour and account layout work at ${width}px in ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 850 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.addInitScript((value) => localStorage.setItem('rsa-lab-theme', value), theme);
        await page.goto('/lecture/gcd');
        await expect(page.getByRole('dialog')).toBeVisible();
        expect(
          (
            await new AxeBuilder({ page })
              .include('dialog')
              .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
              .analyze()
          ).violations,
        ).toEqual([]);
        await page.getByRole('button', { name: 'Show me how' }).click();
        for (let index = 0; index < LESSON_GUIDES['/lecture/gcd'].steps.length; index++) {
          await expect
            .poll(async () => {
              const bounds = await page.locator('.guide-card').boundingBox();
              const spot = await page.locator('.guide-spot').boundingBox();
              if (!bounds || !spot) return false;
              const overlap =
                Math.max(
                  0,
                  Math.min(bounds.x + bounds.width, spot.x + spot.width) -
                    Math.max(bounds.x, spot.x),
                ) *
                Math.max(
                  0,
                  Math.min(bounds.y + bounds.height, spot.y + spot.height) -
                    Math.max(bounds.y, spot.y),
                );
              return (
                bounds.x >= 0 &&
                bounds.x + bounds.width <= width &&
                bounds.y >= 0 &&
                bounds.y + bounds.height <= 851 &&
                overlap === 0
              );
            })
            .toBe(true);
          await page
            .getByRole('dialog')
            .getByRole('button', {
              name:
                index === LESSON_GUIDES['/lecture/gcd'].steps.length - 1
                  ? 'Finish & explore'
                  : 'Next →',
              exact: true,
            })
            .click();
        }
        for (const route of ['/account', '/privacy']) {
          await page.goto(route);
          await expect(page.locator('.account-sheet h1')).toBeVisible();
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          ).toBe(true);
          expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        }
      });
    }

  test('old interfaces cannot be opened, including with a stored interface preference', async ({
    page,
  }) => {
    await page.addInitScript(() => localStorage.setItem('rsa-lab-interface', 'workshop'));
    for (const path of [
      '/',
      '/legacy',
      '/playground',
      '/playground/learn/keys',
      '/learn/euclid',
      '/break/factoring',
      '/playground/unknown',
    ]) {
      await page.goto(path);
      await expect(page.locator('.lecture')).toBeVisible();
      await expect(page.locator('.workshop-host, .lab-shell')).toHaveCount(0);
      await expect(page.locator('a[href^="/legacy"], a[href^="/playground"]')).toHaveCount(0);
      if (await page.getByRole('dialog').isVisible()) await page.keyboard.press('Escape');
    }
    await page.goto('/learn/euclid?m=160&b=7');
    await expect(page).toHaveURL('/lecture/inverse?m=160&b=7');
  });

  test('tour supports keyboard focus and browser history without leaving an overlay', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Start with lesson 1' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('dialog')))).toBe(
      true,
    );
    await page.goBack();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('link', { name: 'Start with lesson 1' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  for (const viewport of [
    { width: 375, height: 812 },
    { width: 812, height: 375 },
  ]) {
    test(`callouts leave their controls visible at ${viewport.width}x${viewport.height}`, async ({
      page,
    }) => {
      test.setTimeout(120000);
      await page.setViewportSize(viewport);
      for (const path of ['/lecture/gcd', '/lecture/keys', '/lecture/start']) {
        await page.goto(path);
        await page.getByRole('button', { name: 'Show me how' }).click();
        for (let i = 0; i < LESSON_GUIDES[path].steps.length; i++) {
          await expect(page.locator('.guide-spot')).toBeVisible();
          await expect
            .poll(async () => {
              const card = (await page.locator('.guide-card').boundingBox())!;
              const spot = (await page.locator('.guide-spot').boundingBox())!;
              return (
                Math.max(
                  0,
                  Math.min(card.x + card.width, spot.x + spot.width) - Math.max(card.x, spot.x),
                ) *
                Math.max(
                  0,
                  Math.min(card.y + card.height, spot.y + spot.height) - Math.max(card.y, spot.y),
                )
              );
            })
            .toBe(0);
          await page
            .getByRole('dialog')
            .getByRole('button', {
              name: i === LESSON_GUIDES[path].steps.length - 1 ? 'Finish & explore' : 'Next →',
              exact: true,
            })
            .click();
        }
      }
    });
  }

  for (const size of [
    { width: 320, height: 568 },
    { width: 812, height: 375 },
  ]) {
    test(`tour buttons stay on screen at ${size.width}x${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      for (const path of ['gcd', 'rsa']) {
        await page.goto(`/lecture/${path}`);
        const guide = page.locator('dialog.lesson-guide[open]');
        await expect(guide).toBeVisible();
        // intro first, then every step of the tour, without scrolling inside the card
        while (await guide.count()) {
          const next = guide.locator('.guide-actions button.primary');
          await expect(next).toBeInViewport({ ratio: 0.95 });
          await next.click();
        }
      }
    });
  }
});
