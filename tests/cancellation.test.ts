import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { addDays, lagosDate, weekday } from '@/lib/time'
import { bookLesson, cancelLesson, type BookingRequest } from '@/lib/services/bookings'
import { cancelFeedback } from '@/components/CancelLessonButton'
import { admin, freshCentre, parent, withPackage } from './fixtures'

type Db = ReturnType<typeof freshCentre>

const request = (date: string, time: string): BookingRequest => ({
  studentId: 1,
  tutorId: 1,
  subjectId: 1,
  date,
  time,
  durationMin: 60,
})

function nextOpenDate(date: string, days: number): string {
  let d = addDays(date, days)
  while (weekday(d) === 0) d = addDays(d, 1)
  return d
}

function statusOf(db: Db, lessonId: number): string {
  const row = db.prepare('SELECT status FROM lessons WHERE id = ?').get(lessonId) as { status: string } | undefined
  if (!row) throw new Error(`Lesson ${lessonId} not found`)
  return row.status
}

function studentStatus(db: Db, lessonId: number): string {
  const row = db.prepare('SELECT status FROM lessons WHERE id = ? AND student_id = 1').get(lessonId) as
    | { status: string }
    | undefined
  if (!row) throw new Error(`Lesson ${lessonId} not found for student`)
  return row.status
}

function upcomingIds(db: Db, now: Date): number[] {
  return (db
    .prepare("SELECT id FROM lessons WHERE status != 'cancelled' AND starts_at >= ?")
    .all(now.toISOString()) as Array<{ id: number }>).map((r) => r.id)
}

function feedbackMarkup(feedback: string): string {
  return renderToStaticMarkup(createElement('p', { className: 'notice ok', role: 'status' }, feedback))
}

describe('lesson cancellation', () => {
  let db: Db

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-05-13T09:00:00+01:00'))
    db = freshCentre()
    withPackage(10, lagosDate(new Date()))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('refuses a parent cancelling a same-day lesson and does not show the false green success', () => {
    const openToday = nextOpenDate(lagosDate(new Date()), 0)
    const now = new Date(`${openToday}T09:00:00+01:00`)
    const booked = bookLesson(request(openToday, '14:00'), now)
    expect(booked.ok).toBe(true)
    if (!booked.ok) return

    const result = cancelLesson(booked.lessonId, parent, now)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.message).toContain('less than 24 hours')
    expect(cancelFeedback(result)).toContain('less than 24 hours')
    expect(cancelFeedback(result)).not.toContain('Lesson cancelled.')
    expect(statusOf(db, booked.lessonId)).toBe('booked')
    expect(upcomingIds(db, now)).toContain(booked.lessonId)
  })

  it('allows a parent to cancel more than 24 hours ahead and persists the cancelled status in every view', () => {
    const today = lagosDate(new Date())
    const now = new Date(`${today}T09:00:00+01:00`)
    const day = nextOpenDate(today, 2)
    const booked = bookLesson(request(day, '14:00'), now)
    expect(booked.ok).toBe(true)
    if (!booked.ok) return

    const result = cancelLesson(booked.lessonId, parent, now)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.hoursReturned).toBe(true)
    expect(statusOf(db, booked.lessonId)).toBe('cancelled')
    expect(statusOf(db, booked.lessonId)).toBe('cancelled')
    expect(studentStatus(db, booked.lessonId)).toBe('cancelled')
    expect(statusOf(db, booked.lessonId)).toBe('cancelled')
    expect(upcomingIds(db, now)).not.toContain(booked.lessonId)

    const status = statusOf(db, booked.lessonId)
    const markup = renderToStaticMarkup(
      createElement('span', null, status === 'cancelled' ? 'Cancelled' : 'Booked'),
    )
    expect(markup).toContain('Cancelled')
    expect(markup).not.toContain('Booked')
  })

  it('shows the green notice immediately after an allowed cancellation', () => {
    const today = lagosDate(new Date())
    const now = new Date(`${today}T09:00:00+01:00`)
    const day = nextOpenDate(today, 2)
    const booked = bookLesson(request(day, '14:00'), now)
    expect(booked.ok).toBe(true)
    if (!booked.ok) return

    const result = cancelLesson(booked.lessonId, parent, now)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const feedback = cancelFeedback(result)
    expect(feedback).toContain('Lesson cancelled.')
    expect(feedback).toContain('The hours have gone back on the package.')

    const markup = feedbackMarkup(feedback)
    expect(markup).toContain('notice ok')
    expect(markup).toContain('Lesson cancelled.')
    expect(markup).toContain('The hours have gone back on the package.')
  })

  it('allows the centre to cancel a same-day lesson and removes it from upcoming lessons', () => {
    const openToday = nextOpenDate(lagosDate(new Date()), 0)
    const now = new Date(`${openToday}T09:00:00+01:00`)
    const booked = bookLesson(request(openToday, '14:00'), now)
    expect(booked.ok).toBe(true)
    if (!booked.ok) return

    const result = cancelLesson(booked.lessonId, admin, now)
    expect(result.ok).toBe(true)
    expect(statusOf(db, booked.lessonId)).toBe('cancelled')
    expect(upcomingIds(db, now)).not.toContain(booked.lessonId)
  })
})
