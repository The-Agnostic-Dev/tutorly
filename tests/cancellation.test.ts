import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, lagosDate, weekday } from '@/lib/time'
import { bookLesson, cancelLesson, type BookingRequest } from '@/lib/services/bookings'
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

function upcomingIds(db: Db, now: Date): number[] {
  return (db
    .prepare("SELECT id FROM lessons WHERE status != 'cancelled' AND starts_at >= ?")
    .all(now.toISOString()) as Array<{ id: number }>).map((r) => r.id)
}

describe('lesson cancellation', () => {
  let db: Db

  beforeEach(() => {
    db = freshCentre()
    withPackage(10, lagosDate(new Date()))
  })

  it('refuses a parent cancelling a same-day lesson inside the free window and keeps it booked', () => {
    const openToday = nextOpenDate(lagosDate(new Date()), 0)
    const now = new Date(`${openToday}T09:00:00+01:00`)
    const booked = bookLesson(request(openToday, '14:00'), now)
    expect(booked.ok).toBe(true)
    if (!booked.ok) return

    const result = cancelLesson(booked.lessonId, parent, now)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.message).toMatch(/less than 24 hours/i)
    expect(result.message).toMatch(/call the centre/i)
    expect(statusOf(db, booked.lessonId)).toBe('booked')
    expect(upcomingIds(db, now)).toContain(booked.lessonId)
  })

  it('allows a parent to cancel more than 24 hours ahead and persists the cancelled status', () => {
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
    expect(upcomingIds(db, now)).not.toContain(booked.lessonId)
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
