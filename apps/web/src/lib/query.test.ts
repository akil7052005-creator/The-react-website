import { describe, expect, it, vi } from 'vitest'
import { ApiError } from './api'
import { onGlobalError, queryClient } from './query'

// The upgrade dialog opens for any query that fails with PLAN_LIMIT, except a background check marked silent
// (the upload window asks whether an event has face guests; a Pro studio gets "Face Recognition is part of the VIP plan").
const planLimit = () => new ApiError(403, 'PLAN_LIMIT', 'Face Recognition is part of the VIP plan.', undefined, { resource: 'faceRecognition' })

describe('global upgrade dialog', () => {
  it('opens for a page query that fails with PLAN_LIMIT', async () => {
    const open = vi.fn()
    const off = onGlobalError('PLAN_LIMIT', open)
    await queryClient.fetchQuery({ queryKey: ['t', 'loud'], queryFn: () => Promise.reject(planLimit()), retry: false }).catch(() => undefined)
    off()
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('stays closed for a silent background check', async () => {
    const open = vi.fn()
    const off = onGlobalError('PLAN_LIMIT', open)
    await queryClient.fetchQuery({ queryKey: ['t', 'quiet'], queryFn: () => Promise.reject(planLimit()), retry: false, meta: { silent: true } }).catch(() => undefined)
    off()
    expect(open).not.toHaveBeenCalled()
  })
})
