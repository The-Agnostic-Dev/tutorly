'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { cancelLessonAction } from '@/app/(app)/lessons/actions'
import type { Outcome } from '@/lib/services/bookings'

type Props = { lessonId: number; cancellable: boolean }

export function cancelFeedback(result: Outcome<{ hoursReturned: boolean }>): string {
  if (!result.ok) return result.message
  return `Lesson cancelled.${result.hoursReturned ? ' The hours have gone back on the package.' : ''}`
}

export function CancelLessonButton({ lessonId, cancellable }: Props) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [done, setDone] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState<string | null>(null)

  function cancel() {
    if (!window.confirm('Cancel this lesson?')) return
    setError(null)
    startTransition(async () => {
      try {
        const result = await cancelLessonAction(lessonId)
        if (result.ok) {
          setNotice(cancelFeedback(result))
          setDone(true)
        } else {
          setError(cancelFeedback(result))
        }
        router.refresh()
      } catch {
        setError('Something went wrong. Please try again.')
      }
    })
  }

  if (done) {
    return (
      <p className="notice ok" role="status">
        {notice}
      </p>
    )
  }
  if (!cancellable) return null

  return (
    <>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <button className="btn danger" type="button" onClick={cancel} disabled={pending}>
        {pending ? 'Cancelling...' : 'Cancel lesson'}
      </button>
    </>
  )
}
