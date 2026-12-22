import { test, expect } from '@playwright/test';

function futureOpenDay(daysAhead: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysAhead);
  while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

async function signIn(page: any, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('tutorly2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

async function openChild(page: any, name: string) {
  await page.goto('/');
  await page.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

function leftOnFirstPackage(page: any) {
  return page.getByTestId('packages').locator('tbody tr').first().locator('[data-col="left"]');
}

async function book(page: any, opts: { student: string; subject: string; tutor: string; date: string; time: string; length: string }) {
  await page.goto('/lessons/new');
  await page.getByLabel('Student').selectOption({ label: opts.student });
  await page.getByLabel('Subject').selectOption({ label: opts.subject });
  await page.getByLabel('Tutor').selectOption({ label: opts.tutor });
  await page.getByLabel('Date').fill(opts.date);
  await page.getByLabel('Start time').selectOption({ label: opts.time });
  await page.getByLabel('Length').selectOption({ label: opts.length });
  await expect(page.getByTestId('slot-status')).toContainText('is free at that time.');
  await page.getByRole('button', { name: 'Book lesson' }).click();
}

test('Done when 1: When a package has exactly X hours remaining, booking a lesson of X hours should succeed without an error.', async ({ page }) => {
  await signIn(page, 'tunde.bakare@example.com');
  await openChild(page, 'Tobi Bakare');
  await expect(leftOnFirstPackage(page)).toHaveText('1.00 h');
  await book(page, {
    student: 'Tobi Bakare',
    subject: 'Physics',
    tutor: 'Kunle Adeyemi',
    date: futureOpenDay(5),
    time: '10:00',
    length: '1 h',
  });
  await expect(page.getByText('Lesson booked.')).toBeVisible();
  await expect(page.getByText(/Not enough hours left on the package/)).toHaveCount(0);
});

test('Done when 2: The error message "Not enough hours left on the package" must not be shown when the remaining hours equal the lesson duration.', async ({ page }) => {
  await signIn(page, 'yusuf.lawal@example.com');
  await openChild(page, 'Musa Lawal');
  await expect(leftOnFirstPackage(page)).toHaveText('2.00 h');

  const day = futureOpenDay(6);
  await book(page, {
    student: 'Musa Lawal',
    subject: 'Mathematics',
    tutor: 'Emeka Bello',
    date: day,
    time: '10:00',
    length: '1 h',
  });
  await expect(page.getByText('Lesson booked.')).toBeVisible();

  await page.getByRole('link', { name: 'Musa Lawal' }).click();
  await expect(leftOnFirstPackage(page)).toHaveText('1.00 h');

  await book(page, {
    student: 'Musa Lawal',
    subject: 'Mathematics',
    tutor: 'Emeka Bello',
    date: day,
    time: '12:00',
    length: '1 h',
  });
  await expect(page.getByText('Lesson booked.')).toBeVisible();
  await expect(page.getByText(/Not enough hours left on the package/)).toHaveCount(0);
  await expect(page.locator('main .notice.error')).toHaveCount(0);
});

test("Done when 3: After a successful booking, the package's remaining hours should be reduced by the lesson duration and the booking should appear in the user's schedule.", async ({ page }) => {
  await signIn(page, 'amaka.eze@example.com');
  await openChild(page, 'Ifeoma Eze');
  await expect(leftOnFirstPackage(page)).toHaveText('2.50 h');

  await book(page, {
    student: 'Ifeoma Eze',
    subject: 'Literature in English',
    tutor: 'Halima Sani',
    date: futureOpenDay(7),
    time: '10:00',
    length: '1 h',
  });
  await expect(page.getByText('Lesson booked.')).toBeVisible();

  await page.getByRole('link', { name: 'Ifeoma Eze' }).click();
  await expect(leftOnFirstPackage(page)).toHaveText('1.50 h');
  const row = page.getByTestId('upcoming').locator('tr', { hasText: 'Literature in English' });
  await expect(row).toContainText('Halima Sani');
  await expect(row).toContainText('1 h');
  await expect(row).toContainText('Booked');
});
