import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { deleteRecording } from '../src/main/deleteRecording'
import { deleteMeetingSummary, deleteMeetingTranscript, listMeetingData } from '../src/main/meetingData'
import { openStore } from '../src/main/store'

describe('meetingData', () => {
  it('lists audio size, summary chars, and transcript counts per non-trashed meeting', () => {
    const dir = mkdtempSync(join(tmpdir(), 'meeting-data-'))
    const store = openStore(':memory:')
    try {
      const m1 = store.createMeeting({ title: 'First', state: 'done', startedAt: 100, endedAt: 200, eventId: null, app: null, attendees: [] })
      const m2 = store.createMeeting({ title: 'Trashed', state: 'done', startedAt: 300, endedAt: 400, eventId: null, app: null, attendees: [] })
      store.db.prepare('UPDATE meetings SET trashed_at = 500 WHERE id = ?').run(m2.id)
      store.setNotes(m1.id, { mine: 'my note', enhanced: 'AI summary', edited: true })
      store.addSegments([
        { meetingId: m1.id, track: 'me', startMs: 0, endMs: 1000, text: 'hello', speaker: null },
        { meetingId: m1.id, track: 'them', startMs: 1000, endMs: 2000, text: 'world', speaker: null },
      ])
      const m1Dir = join(dir, m1.id)
      mkdirSync(join(m1Dir, 'original'), { recursive: true })
      writeFileSync(join(m1Dir, 'me.m4a'), Buffer.alloc(1200))
      writeFileSync(join(m1Dir, 'original', 'them.wav'), Buffer.alloc(800))
      writeFileSync(join(m1Dir, 'other.txt'), 'ignore')

      const list = listMeetingData({ store, dirOf: (id) => join(dir, id), busy: () => false })
      expect(list).toEqual([{
        id: m1.id,
        title: 'First',
        startedAt: 100,
        state: 'done',
        busy: false,
        audioBytes: 2000,
        summaryChars: 'AI summary'.length,
        transcriptCount: 2,
      }])
      expect(list.find((x) => x.id === m2.id)).toBeUndefined()
    } finally { store.close(); rmSync(dir, { recursive: true, force: true }) }
  })

  it('deletes summary while preserving personal notes and transcript', () => {
    const store = openStore(':memory:')
    try {
      const m = store.createMeeting({ title: 'Call', state: 'done', startedAt: 1, endedAt: 2, eventId: null, app: null, attendees: [] })
      store.setNotes(m.id, { mine: 'keep mine', enhanced: 'remove summary', edited: true })
      store.setWrittenWith(m.id, '[]')
      store.addSegments([{ meetingId: m.id, track: 'me', startMs: 0, endMs: 500, text: 'line', speaker: null }])

      const cancel = vi.fn()
      const notify = vi.fn()
      expect(deleteMeetingSummary(m.id, { store, cancel, busy: () => false, notify })).toBe(true)
      expect(cancel).toHaveBeenCalledWith(m.id)
      expect(notify).toHaveBeenCalledWith(m.id)
      expect(store.notes(m.id)).toEqual({ mine: 'keep mine', enhanced: null, edited: false })
      expect(store.writtenWith(m.id)).toBeNull()
      expect(store.segments(m.id)).toHaveLength(1)
    } finally { store.close() }
  })

  it('deletes transcript segments while preserving notes and clearing pending flag', async () => {
    const store = openStore(':memory:')
    try {
      const m = store.createMeeting({ title: 'Call', state: 'done', startedAt: 1, endedAt: 2, eventId: null, app: null, attendees: [], transcriptionPending: true })
      store.setNotes(m.id, { mine: 'mine', enhanced: 'summary', edited: false })
      store.addSegments([{ meetingId: m.id, track: 'them', startMs: 0, endMs: 500, text: 'asr text', speaker: null }])

      const cancel = vi.fn()
      const settle = vi.fn(async () => {})
      const notify = vi.fn()
      expect(await deleteMeetingTranscript(m.id, { store, cancel, busy: () => false, settle, notify })).toBe(true)
      expect(cancel).toHaveBeenCalledWith(m.id)
      expect(settle).toHaveBeenCalledWith(m.id)
      expect(notify).toHaveBeenCalledWith(m.id)
      expect(store.segments(m.id)).toEqual([])
      expect(store.meeting(m.id)?.transcriptionPending).toBeFalsy()
      expect(store.notes(m.id).enhanced).toBe('summary')
    } finally { store.close() }
  })

  it('blocks summary and transcript deletion while recording or busy', async () => {
    const store = openStore(':memory:')
    try {
      const rec = store.createMeeting({ title: 'Live', state: 'recording', startedAt: 1, endedAt: null, eventId: null, app: null, attendees: [] })
      const done = store.createMeeting({ title: 'Busy', state: 'done', startedAt: 2, endedAt: 3, eventId: null, app: null, attendees: [] })
      expect(deleteMeetingSummary(rec.id, { store, cancel: () => {}, busy: () => false, notify: () => {} })).toBe(false)
      expect(await deleteMeetingTranscript(done.id, { store, cancel: () => {}, busy: () => true, settle: async () => {}, notify: () => {} })).toBe(false)
    } finally { store.close() }
  })

  it('deletes untranscribed audio when allowUntranscribed is enabled', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'meeting-audio-'))
    const store = openStore(':memory:')
    try {
      const m = store.createMeeting({ title: 'No ASR', state: 'done', startedAt: 1, endedAt: 2, eventId: null, app: null, attendees: [] })
      const mDir = join(dir, m.id)
      mkdirSync(mDir, { recursive: true })
      const file = join(mDir, 'me.m4a')
      writeFileSync(file, Buffer.alloc(100))

      expect(await deleteRecording(m.id, {
        store, dirOf: () => mDir, busy: () => false, settle: async () => {}, removed: () => {},
      })).toBe('not-transcribed')
      expect(existsSync(file)).toBe(true)

      expect(await deleteRecording(m.id, {
        store, dirOf: () => mDir, busy: () => false, settle: async () => {}, removed: () => {}, allowUntranscribed: true,
      })).toBe('deleted')
      expect(existsSync(file)).toBe(false)
    } finally { store.close(); rmSync(dir, { recursive: true, force: true }) }
  })
})
