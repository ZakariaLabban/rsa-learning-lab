import type { BrowserContext } from '@playwright/test';
import { LESSONS } from '../../src/features/lecture/lessons';

// The question was answered with yes, so guides open by themselves.
export async function enableLessonGuides(context: BrowserContext) {
  await context.addInitScript(() => {
    try {
      if (localStorage.getItem('rsa-lab-guide.v1:auto') === null)
        localStorage.setItem('rsa-lab-guide.v1:auto', 'yes');
    } catch {
      /* a test may block storage */
    }
  });
}

// Calculation regressions opt out explicitly. Onboarding is tested separately.
export async function disableLessonGuides(context: BrowserContext) {
  await context.addInitScript(
    (paths) => {
      localStorage.setItem('rsa-lab-guide.v1:auto', 'no');
      for (const path of paths) localStorage.setItem(`rsa-lab-guide.v1:${path}`, 'hidden');
    },
    LESSONS.map((lesson) => lesson.path),
  );
}
