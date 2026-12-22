import { test, expect } from '@playwright/test';

function lagosToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function addDays(date: string, days: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function openDate(offset: number) {
  let date = addDays(lagosToday(), offset);
  while (new Date(`${date}T12:00:00Z`).getUTCDay() === 0) date = addDays(date, 1);
  return date;
}

async function signIn(page: any, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('tutorly2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

async function bookLesson(page: any, studentName: string, date: string, time: string) {
  await page.goto('/lessons/new');
  await page.getByLabel('Student').selectOption({ label: studentName });
  await page.getByLabel('Subject').selectOption({ label: 'English Language' });
  await page.getByLabel('Tutor').selectOption({ label: 'Halima Sani' });
  await page.getByLabel('Date').fill(date);
  await page.getByLabel('Start time').selectOption(time);
  await page.getByLabel('Length').selectOption({ label: '45 min' });
  await expect(page.getByTestId('slot-status')).toContainText('is free at that time.');
  await page.getByRole('button', { name: 'Book lesson' }).click();
  await expect(page.getByTestId('lesson-status')).toHaveText('Booked');
  return {
    when: await page.getByTestId('lesson-when').innerText(),
    studentHref: await page.getByRole('link', { name: studentName }).getAttribute('href'),
  };
}

async function cancelLesson(page: any) {
  page.once('dialog', (dialog: any) => dialog.accept());
  await page.getByRole('button', { name: 'Cancel lesson' }).click();
  await expect(page.getByRole('status')).toContainText('Lesson cancelled.');
  await expect(page.getByRole('status')).toHaveClass(/notice ok/);
  await expect(page.getByTestId('lesson-status')).toHaveText('Cancelled');
}

test(`Done when 1: After a user cancels a lesson, the lesson status is updated to 'Cancelled' in the database and remains 'Cancelled' after any page reload or navigation.`, async ({ page }) => {
  await signIn(page, 'ngozi.okoro@example.com');
  const { when, studentHref } = await bookLesson(page, 'Ebuka Okoro', openDate(12), '10:00');

  await cancelLesson(page);
  await page.reload();
  await expect(page.getByTestId('lesson-status')).toHaveText('Cancelled');

  expect(studentHref).toBeTruthy();
  await page.goto(studentHref!);
  const row = page.locator('tr', { hasText: when });
  await expect(row.getByTestId('lesson-status')).toHaveText('Cancelled');

  await page.reload();
  await expect(page.locator('tr', { hasText: when }).getByTestId('lesson-status')).toHaveText('Cancelled');
});

test(`Done when 2: The UI displays a green 'Lesson cancelled.' badge immediately after cancellation and no longer shows the lesson as 'Booked' in any view (student portal, staff front‑desk view, or API).`, async ({ page }) => {
  await signIn(page, 'ngozi.okoro@example.com');
  const { when, studentHref } = await bookLesson(page, 'Ebuka Okoro', openDate(13), '11:00');

  await cancelLesson(page);
  await expect(page.getByTestId('lesson-status')).not.toHaveText('Booked');

  expect(studentHref).toBeTruthy();
  await page.goto(studentHref!);
  const studentRow = page.locator('tr', { hasText: when });
  await expect(studentRow.getByTestId('lesson-status')).toHaveText('Cancelled');
  await expect(studentRow).not.toContainText('Booked');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, 'admin@tutorly.ng');
  await page.goto(studentHref!);
  const staffRow = page.locator('tr', { hasText: when });
  await expect(staffRow.getByTestId('lesson-status')).toHaveText('Cancelled');
  await expect(staffRow).not.toContainText('Booked');
});
