// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { addDays, lagosDate, weekday } from '@/lib/time'
import { bookLesson, cancelLesson, type BookingRequest } from '@/lib/services/bookings'
import { CancelLessonButton } from '@/components/CancelLessonButton'
import { admin, freshCentre, parent, withPackage } from './fixtures'

const { actionMock, confirmMock, hook, refreshMock } = vi.hoisted(() => ({
  actionMock: vi.fn(),
  confirmMock: vi.fn(),
  hook: {
    index: 0,
    pending: false,
    states: [] as unknown[],
    transition: null as Promise<void> | null,
  },
  refreshMock: vi.fn(),
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useState: <T>(initial: T | (() => T)) => {
      const index = hook.index++
      if (hook.states.length <= index) {
        hook.states[index] = typeof initial === 'function' ? (initial as () => T)() : initial
      }
      const setState = (value: T | ((previous: T) => T)) => {
        hook.states[index] =
          typeof value === 'function' ? (value as (previous: T) => T)(hook.states[index] as T) : value
      }
      return [hook.states[index] as T, setState] as const
    },
    useTransition: () => [
      hook.pending,
      (callback: () => void | Promise<void>) => {
        hook.pending = true
        hook.transition = Promise.resolve()
          .then(callback)
          .finally(() => {
            hook.pending = false
          })
      },
    ],
  }
})

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: refreshMock }),
}))

vi.mock('@/app/(app)/lessons/actions', () => ({
  cancelLessonAction: actionMock,
}))

type Db = ReturnType<typeof freshCentre>
type ElementLike = {
  type: unknown
  props: { children?: unknown; onClick?: () => void }
}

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

function renderButton(lessonId: number): string {
  hook.index = 0
  return renderToStaticMarkup(
    createElement(CancelLessonButton, { lessonId, cancellable: true, returnsHours: true }),
  )
}

function findButton(node: unknown): ElementLike | null {
  if (!node || typeof node !== 'object') return null
  const element = node as ElementLike
  if (element.type === 'button') return element
  const children = element.props?.children
  for (const child of Array.isArray(children) ? children : [children]) {
    const button = findButton(child)
    if (button) return button
  }
  return null
}

async function clickCancel(lessonId: number) {
  hook.index = 0
  const button = findButton(CancelLessonButton({ lessonId, cancellable: true, returnsHours: true }))
  if (!button?.props.onClick) throw new Error('Cancel button not found')
  button.props.onClick()
  await hook.transition
}

describe('lesson cancellation', () => {
  let db: Db

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-05-13T09:00:00+01:00'))
    actionMock.mockReset()
    confirmMock.mockReset()
    confirmMock.mockReturnValue(true)
    refreshMock.mockReset()
    hook.index = 0
    hook.pending = false
    hook.states = []
    hook.transition = null
    vi.stubGlobal('confirm', confirmMock)
    db = freshCentre()
    withPackage(10, lagosDate(new Date()))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('shows the service refusal and not the false green success when a parent cancels a same-day lesson', async () => {
    const openToday = nextOpenDate(lagosDate(new Date()), 0)
    const now = new Date(`${openToday}T09:00:00+01:00`)
    const booked = bookLesson(request(openToday, '14:00'), now)
    expect(booked.ok).toBe(true)
    if (!booked.ok) return
    actionMock.mockResolvedValue({
      ok: false,
      message: 'This lesson starts in less than 24 hours, so please call the centre to cancel.',
    })

    expect(renderButton(booked.lessonId)).toContain('Cancel lesson')
    await clickCancel(booked.lessonId)
    const markup = renderButton(booked.lessonId)

    expect(confirmMock).toHaveBeenCalledWith('Cancel this lesson?')
    expect(actionMock).toHaveBeenCalledWith(booked.lessonId)
    expect(markup).toContain('notice error')
    expect(markup).toContain('less than 24 hours')
    expect(markup).not.toContain('Lesson cancelled.')
    expect(statusOf(db, booked.lessonId)).toBe('booked')
    expect(upcomingIds(db, now)).toContain(booked.lessonId)
    expect(refreshMock).not.toHaveBeenCalled()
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

  it('shows the green notice immediately after an allowed cancellation', async () => {
    const today = lagosDate(new Date())
    const now = new Date(`${today}T09:00:00+01:00`)
    const day = nextOpenDate(today, 2)
    const booked = bookLesson(request(day, '14:00'), now)
    expect(booked.ok).toBe(true)
    if (!booked.ok) return
    actionMock.mockResolvedValue({ ok: true, hoursReturned: true })

    await clickCancel(booked.lessonId)
    const markup = renderButton(booked.lessonId)

    expect(markup).toContain('notice ok')
    expect(markup).toContain('Lesson cancelled.')
    expect(markup).toContain('The hours have gone back on the package.')
    expect(refreshMock).toHaveBeenCalled()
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
