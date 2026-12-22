import { beforeEach, describe, expect, it } from 'vitest'
import { getDb } from '@/lib/db'
import { getLesson } from '@/lib/data/lessons'
import { upcomingLessons } from '@/lib/data/students'
import { drawDown, packagesForStudent } from '@/lib/data/packages'
import { bookLesson, cancelLesson, checkSlot, validateSlot, type BookingRequest } from '@/lib/services/bookings'
import { admin, freshCentre, parent, withPackage } from './fixtures'

// Wednesday 4 November 2026, 09:00 in Lagos
const NOW = new Date('2026-11-04T08:00:00.000Z')

function request(overrides: Partial<BookingRequest> = {}): BookingRequest {
  return { studentId: 1, tutorId: 1, subjectId: 1, date: '2026-11-06', time: '16:00', durationMin: 60, ...overrides }
}

describe('validateSlot', () => {
  beforeEach(() => {
    freshCentre()
  })

  it('accepts a normal afternoon lesson', () => {
    expect(validateSlot(request(), NOW)).toBeNull()
  })

  it('accepts an 08:00 start', () => {
    const problem = validateSlot(request({ time: '08:00' }), NOW)
    expect(problem).not.toBe('Lessons run between 08:00 and 20:00.')
    expect(problem).toBeNull()
  })

  it('still accepts 08:30 and refuses a lesson finishing after 20:00', () => {
    expect(validateSlot(request({ time: '08:30' }), NOW)).toBeNull()
    expect(validateSlot(request({ time: '19:30' }), NOW)).toMatch(/between/)
  })

  it('refuses Sundays, late finishes and the past', () => {
    expect(validateSlot(request({ date: '2026-11-08' }), NOW)).toMatch(/Sundays/)
    expect(validateSlot(request({ time: '19:30' }), NOW)).toMatch(/between/)
    expect(validateSlot(request({ date: '2026-11-03' }), NOW)).toMatch(/passed/)
  })

  it('refuses a subject the tutor does not teach', () => {
    expect(validateSlot(request({ subjectId: 2 }), NOW)).toMatch(/does not teach/)
  })
})

describe('booking and cancelling', () => {
  beforeEach(() => {
    freshCentre()
  })

  it('draws the lesson from the package', () => {
    withPackage(10, '2026-10-20')
    const result = bookLesson(request({ durationMin: 90 }), NOW)
    expect(result.ok).toBe(true)
    expect(packagesForStudent(1)[0].hoursRemaining).toBe(8.5)
  })

  it('bills pay as you go when there is no package', () => {
    const result = bookLesson(request(), NOW)
    expect(result).toMatchObject({ ok: true, packageId: null })
  })

  it('books an 08:00 lesson without an error', () => {
    const booked = bookLesson(request({ time: '08:00' }), NOW)
    expect(booked.ok).toBe(true)
    if (!booked.ok) throw new Error(booked.message)
    const lesson = getLesson(booked.lessonId)
    expect(lesson).not.toBeNull()
    expect(lesson?.status).toBe('booked')
    expect(lesson?.durationMin).toBe(60)
  })

  it('books an 08:30 lesson as before', () => {
    const booked = bookLesson(request({ time: '08:30' }), NOW)
    expect(booked.ok).toBe(true)
    if (!booked.ok) throw new Error(booked.message)
    expect(getLesson(booked.lessonId)?.status).toBe('booked')
  })

  it('refuses when the package is short', () => {
    withPackage(0.5, '2026-10-20')
    const result = bookLesson(request(), NOW)
    expect(result).toMatchObject({ ok: false })
  })

  it('shows a clash while the form is being filled in', () => {
    bookLesson(request(), NOW)
    expect(checkSlot(request({ time: '16:30', studentId: 1 }), NOW)).toMatchObject({ ok: false })
    expect(checkSlot(request({ time: '17:00' }), NOW)).toEqual({ ok: true })
  })

  it('refuses a second student when the tutor is already booked', () => {
    const first = bookLesson(request(), NOW)
    expect(first.ok).toBe(true)
    getDb()
      .prepare("INSERT INTO students (id, name, class_level, parent_id) VALUES (2, 'Chioma Okoro', 'JSS 3', 3)")
      .run()

    const sameTime = bookLesson(request({ studentId: 2 }), NOW)
    expect(sameTime.ok).toBe(false)
    if (!sameTime.ok) expect(sameTime.message).toMatch(/already has a lesson/)

    const overlapping = bookLesson(request({ studentId: 2, time: '16:30' }), NOW)
    expect(overlapping.ok).toBe(false)
    if (!overlapping.ok) expect(overlapping.message).toMatch(/already has a lesson/)

    const free = bookLesson(request({ studentId: 2, time: '17:00' }), NOW)
    if (!free.ok) throw new Error(free.message)
    const lessons = upcomingLessons(2, NOW.toISOString())
    expect(lessons).toHaveLength(1)
    expect(lessons[0].id).toBe(free.lessonId)
  })

  it('returns hours when cancelled two days ahead', () => {
    withPackage(10, '2026-10-20')
    const booked = bookLesson(request(), NOW)
    if (!booked.ok) throw new Error(booked.message)
    expect(cancelLesson(booked.lessonId, parent, NOW)).toEqual({ ok: true, hoursReturned: true })
    expect(packagesForStudent(1)[0].hoursRemaining).toBe(10)
    expect(getLesson(booked.lessonId)?.status).toBe('cancelled')
  })

  it('keeps the hours on a late cancellation by the centre', () => {
    withPackage(10, '2026-10-20')
    const booked = bookLesson(request({ date: '2026-11-04', time: '15:00' }), NOW)
    if (!booked.ok) throw new Error(booked.message)
    expect(cancelLesson(booked.lessonId, admin, NOW)).toEqual({ ok: true, hoursReturned: false })
    expect(packagesForStudent(1)[0].hoursRemaining).toBe(9)
  })
})

describe('upcomingLessons ordering', () => {
  beforeEach(() => {
    freshCentre()
  })

  it('returns booked lessons in chronological order', () => {
    const first = bookLesson(request({ date: '2026-11-07', time: '16:00' }), NOW)
    const second = bookLesson(request({ date: '2026-11-05', time: '15:00' }), NOW)
    const third = bookLesson(request({ date: '2026-11-06', time: '17:00' }), NOW)
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(third.ok).toBe(true)

    const lessons = upcomingLessons(1, NOW.toISOString())
    const starts = lessons.map(l => l.startsAt)
    expect(starts).toEqual([...starts].sort())
  })
})

describe('exact hour balances', () => {
  beforeEach(() => {
    freshCentre()
  })

  it('books a 60-minute lesson when exactly 1 hour is left', () => {
    const pkg = withPackage(10, '2026-10-20')
    for (const minutes of [90, 60, 40, 60, 30, 40, 30, 60, 40, 90]) drawDown(pkg, minutes)
    expect(packagesForStudent(1)[0].hoursRemaining).toBeCloseTo(1)

    const result = bookLesson(request({ durationMin: 60 }), NOW)
    if (!result.ok) expect(result.message).not.toMatch(/Not enough hours left on the package/)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.message)

    expect(packagesForStudent(1)[0].hoursRemaining).toBe(0)
    expect(upcomingLessons(1, NOW.toISOString()).map(l => l.id)).toContain(result.lessonId)
  })

  it('books a 30-minute lesson when exactly 30 minutes are left', () => {
    const pkg = withPackage(10, '2026-10-20')
    for (const minutes of [90, 60, 40, 60, 30, 40, 30, 60, 40, 90, 30]) drawDown(pkg, minutes)
    expect(packagesForStudent(1)[0].hoursRemaining).toBeCloseTo(0.5)

    const result = bookLesson(request({ durationMin: 30 }), NOW)
    if (!result.ok) expect(result.message).not.toMatch(/Not enough hours left on the package/)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.message)

    expect(packagesForStudent(1)[0].hoursRemaining).toBe(0)
    expect(upcomingLessons(1, NOW.toISOString()).map(l => l.id)).toContain(result.lessonId)
  })
})
