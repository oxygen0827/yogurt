import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { MeetingDataItem } from '../shared/types'
import { isId } from './ipcArgs'
import type { Meeting, Store } from './store'

const AUDIO_FILE = /^(me|them)(\.\d+)?(\.joined)?\.(m4a|ogg|wav|f32)(\.joined|\.tmp)?$/

function dirBytes(dir: string): number {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return 0 }
  let total = 0
  for (const e of entries) {
    const full = join(dir, e.name)
    try {
      if (e.isDirectory()) total += dirBytes(full)
      else if (e.isFile()) total += lstatSync(full).size
    } catch { /* ignore vanished files */ }
  }
  return total
}

export function meetingAudioBytes(dir: string): number {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return 0 }
  let total = 0
  for (const e of entries) {
    const full = join(dir, e.name)
    try {
      if (e.isDirectory() && e.name === 'original') total += dirBytes(full)
      else if (e.isFile() && AUDIO_FILE.test(e.name)) total += lstatSync(full).size
    } catch { /* ignore vanished files */ }
  }
  return total
}

type Row = {
  id: string
  title: string
  started_at: number
  state: Meeting['state']
  summary_chars: number
  transcript_count: number
}

export function listMeetingData(p: {
  store: Pick<Store, 'db'>
  dirOf: (id: string) => string
  busy: (id: string) => boolean
}): MeetingDataItem[] {
  const rows = p.store.db.prepare(`
    SELECT m.id, m.title, m.started_at, m.state,
      length(coalesce(n.enhanced, '')) AS summary_chars,
      (SELECT count(*) FROM segments s WHERE s.meeting_id = m.id AND s.hidden = 0) AS transcript_count
    FROM meetings m
    LEFT JOIN notes n ON n.meeting_id = m.id
    WHERE m.trashed_at IS NULL
    ORDER BY m.started_at DESC, m.id DESC
  `).all() as Row[]
  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    startedAt: Number(r.started_at),
    state: r.state,
    busy: r.state === 'recording' || p.busy(String(r.id)),
    audioBytes: meetingAudioBytes(p.dirOf(String(r.id))),
    summaryChars: Number(r.summary_chars ?? 0),
    transcriptCount: Number(r.transcript_count ?? 0),
  }))
}

export function deleteMeetingSummary(id: unknown, p: {
  store: Pick<Store, 'db' | 'meeting'>
  cancel: (id: string) => void
  busy: (id: string) => boolean
  notify: (id: string) => void
}): boolean {
  if (!isId(id)) return false
  const m = p.store.meeting(id)
  if (!m || m.state === 'recording' || p.busy(id)) return false
  p.cancel(id)
  p.store.db.prepare('UPDATE notes SET enhanced = NULL, edited = 0, written_with = NULL WHERE meeting_id = ?').run(id)
  p.notify(id)
  return true
}

export async function deleteMeetingTranscript(id: unknown, p: {
  store: Pick<Store, 'db' | 'meeting'>
  cancel: (id: string) => void
  busy: (id: string) => boolean
  settle: (id: string) => Promise<void>
  notify: (id: string) => void
}): Promise<boolean> {
  if (!isId(id)) return false
  const m = p.store.meeting(id)
  if (!m || m.state === 'recording' || p.busy(id)) return false
  p.cancel(id)
  let timer: NodeJS.Timeout | undefined
  try {
    await Promise.race([
      p.settle(id),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('transcript is still settling')), 30_000)
      }),
    ])
  } catch {
    return false
  } finally { clearTimeout(timer) }
  const after = p.store.meeting(id)
  if (!after || after.state === 'recording' || p.busy(id)) return false
  p.store.db.exec('SAVEPOINT delete_transcript')
  try {
    p.store.db.prepare('DELETE FROM segments WHERE meeting_id = ?').run(id)
    p.store.db.prepare('UPDATE meetings SET transcription_pending = 0 WHERE id = ?').run(id)
    p.store.db.exec('RELEASE delete_transcript')
  } catch (e) {
    p.store.db.exec('ROLLBACK TO delete_transcript; RELEASE delete_transcript')
    throw e
  }
  p.notify(id)
  return true
}
