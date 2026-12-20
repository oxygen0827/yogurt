import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { openStore } from '../src/main/store'
import { speakerReview } from '../src/main/speakerReview'

const unit = (axis: number, value = 1) => {
  const v = new Array<number>(192).fill(0)
  v[axis] = value
  return v
}

it('requires first-meeting confirmation, saves labels before the notes gate, then matches a later meeting', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'speaker-review-'))
  const store = openStore(':memory:')
  try {
    const start = () => {
      const m = store.createMeeting({ title: 'Meeting', state: 'done', startedAt: 1, endedAt: 8000, eventId: null, app: null, attendees: [] })
      store.addSegments([{ meetingId: m.id, track: 'them', startMs: 500, endMs: 5000, text: '讨论安排', speaker: null }])
      return m.id
    }
    const infer = vi.fn(async () => ({
      voices: [{ id: 0, vector: [1, ...new Array<number>(191).fill(0)], sampleMs: 700, sampleEndMs: 4500 }],
      turns: [{ startMs: 500, endMs: 5000, speaker: 0 }],
    }))
    const review = speakerReview({ dir, store, target: () => 'spark', track: () => 'test.wav', infer, changed: () => {} })
    const a = start()
    expect(await review.beforeSummary(a)).toBe(false)
    expect(review.view(a).voices[0].name).toBe('')
    expect(review.apply(a, ['测试参与者'])).toBe(true)
    expect(await review.beforeSummary(a)).toBe(true)
    expect(store.segments(a)[0].speaker).toBe('测试参与者')
    expect(review.profileNames()).toEqual(['测试参与者'])
    expect(review.renameProfile('测试参与者', '新姓名')).toBe(true)
    const b = start()
    store.addSegments([{ meetingId: b, track: 'them', startMs: 700, endMs: 1200, text: '确认', speaker: '会议客户端姓名' }])
    expect(await review.beforeSummary(b)).toBe(true)
    expect(store.segments(b).map(s => s.speaker)).toEqual(['新姓名', '会议客户端姓名'])
    expect(infer).toHaveBeenCalledTimes(2)
    expect(review.removeProfile('新姓名')).toBe(true)
    expect(review.profileNames()).toEqual([])
    expect(store.segments(b)[0].speaker).toBe('新姓名')
    const c = start()
    store.setSegmentSpeakers(store.segments(c).map(s => ({ id: s.id, speaker: '会议客户端姓名' })))
    expect(await review.beforeSummary(c)).toBe(true)
    expect(infer).toHaveBeenCalledTimes(2)
    expect(await review.beforeSummary(start())).toBe(false)
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('reinforces an existing voice profile with additional vectors without overwriting earlier ones', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'speaker-review-reinforce-'))
  const store = openStore(':memory:')
  try {
    const start = () => {
      const m = store.createMeeting({ title: 'Meeting', state: 'done', startedAt: 1, endedAt: 8000, eventId: null, app: null, attendees: [] })
      store.addSegments([{ meetingId: m.id, track: 'them', startMs: 500, endMs: 5000, text: '讨论安排', speaker: null }])
      return m.id
    }
    const v1 = unit(0)
    const v2 = unit(1)
    let current = v1
    const infer = vi.fn(async () => ({
      voices: [{ id: 0, vector: current, sampleMs: 700, sampleEndMs: 4500 }],
      turns: [{ startMs: 500, endMs: 5000, speaker: 0 }],
    }))
    const review = speakerReview({ dir, store, target: () => 'spark', track: () => 'test.wav', infer, changed: () => {} })

    const m1 = start()
    expect(await review.beforeSummary(m1)).toBe(false)
    expect(review.apply(m1, ['张三'])).toBe(true)

    current = v2
    const m2 = start()
    expect(await review.beforeSummary(m2)).toBe(false)
    expect(review.apply(m2, ['张三'])).toBe(true)

    // Both the original and newly confirmed voiceprints now match automatically.
    current = v1
    const m3 = start()
    expect(await review.beforeSummary(m3)).toBe(true)
    expect(store.segments(m3)[0].speaker).toBe('张三')

    current = v2
    const m4 = start()
    expect(await review.beforeSummary(m4)).toBe(true)
    expect(store.segments(m4)[0].speaker).toBe('张三')

    const saved = JSON.parse(readFileSync(join(dir, 'profiles.json'), 'utf8')) as Array<{ name: string; vectors: number[][] }>
    expect(saved).toEqual([{ name: '张三', vectors: [v1, v2] }])
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('migrates legacy single-vector profiles and caps reinforced vectors per person', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'speaker-review-legacy-'))
  const store = openStore(':memory:')
  try {
    const start = () => {
      const m = store.createMeeting({ title: 'Meeting', state: 'done', startedAt: 1, endedAt: 8000, eventId: null, app: null, attendees: [] })
      store.addSegments([{ meetingId: m.id, track: 'them', startMs: 500, endMs: 5000, text: '讨论安排', speaker: null }])
      return m.id
    }
    const legacy = unit(0)
    writeFileSync(join(dir, 'profiles.json'), JSON.stringify([{ name: '李四', vector: legacy }]))

    let current = legacy
    const infer = vi.fn(async () => ({
      voices: [{ id: 0, vector: current, sampleMs: 700, sampleEndMs: 4500 }],
      turns: [{ startMs: 500, endMs: 5000, speaker: 0 }],
    }))
    const review = speakerReview({ dir, store, target: () => 'spark', track: () => 'test.wav', infer, changed: () => {} })

    const m1 = start()
    expect(await review.beforeSummary(m1)).toBe(true)
    expect(store.segments(m1)[0].speaker).toBe('李四')

    // Enroll 9 more distinct vectors -> total capped at 8 most recent distinct vectors.
    for (let axis = 1; axis <= 9; axis++) {
      current = unit(axis)
      const id = start()
      expect(await review.beforeSummary(id)).toBe(false)
      expect(review.apply(id, ['李四'])).toBe(true)
    }

    const saved = JSON.parse(readFileSync(join(dir, 'profiles.json'), 'utf8')) as Array<{ name: string; vectors: number[][] }>
    expect(saved).toHaveLength(1)
    expect(saved[0].name).toBe('李四')
    expect(saved[0].vectors).toHaveLength(8)
    expect(saved[0].vectors[0]).toEqual(unit(2))
    expect(saved[0].vectors[7]).toEqual(unit(9))
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }) }
})
