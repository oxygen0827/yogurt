import { useCallback, useEffect, useMemo, useState } from 'react'
import { language } from '../../../shared/i18n'
import type { MeetingDataItem } from '../../../shared/types'

type TargetKind = 'audio' | 'summary' | 'transcript'
type FilterKind = 'all' | TargetKind

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(0)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb.toFixed(1)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}

function formatDate(ms: number, zh: boolean): string {
  return new Date(ms).toLocaleString(zh ? 'zh-CN' : undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function MeetingDataManager({ openMeeting, standalone = false }: { openMeeting: (id: string) => void; standalone?: boolean }) {
  const zh = language().startsWith('zh')
  const [items, setItems] = useState<MeetingDataItem[]>()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<FilterKind>('all')
  const [confirm, setConfirm] = useState<{ id: string; kind: TargetKind }>()
  const [pending, setPending] = useState<string>()
  const [status, setStatus] = useState('')

  const load = useCallback(async () => {
    try {
      setItems(await window.yogurt.meetingData.list())
    } catch {
      setStatus(zh ? '无法读取会议数据列表。' : 'Could not load meeting data.')
    }
  }, [zh])

  useEffect(() => {
    void load()
    return window.yogurt.meetings.onChange(() => { void load() })
  }, [load])

  const filtered = useMemo(() => {
    if (!items) return []
    const q = query.trim().toLowerCase()
    return items.filter((m) => {
      if (q && !m.title.toLowerCase().includes(q)) return false
      if (filter === 'audio') return m.audioBytes > 0
      if (filter === 'summary') return m.summaryChars > 0
      if (filter === 'transcript') return m.transcriptCount > 0
      return true
    })
  }, [items, query, filter])

  const totalAudio = useMemo(() => (items ?? []).reduce((sum, m) => sum + m.audioBytes, 0), [items])

  async function remove(id: string, kind: TargetKind) {
    const key = `${id}:${kind}`
    setPending(key)
    setStatus('')
    try {
      if (kind === 'audio') {
        const res = await window.yogurt.meetingData.deleteAudio(id)
        if (res !== 'deleted') {
          setStatus(zh ? '当前无法删除该原音频，请稍后重试。' : 'Could not delete the audio right now.')
          return
        }
        setStatus(zh ? '原音频已删除。' : 'Audio deleted.')
      } else if (kind === 'summary') {
        const ok = await window.yogurt.meetingData.deleteSummary(id)
        if (!ok) {
          setStatus(zh ? '当前无法删除该摘要。' : 'Could not delete the summary.')
          return
        }
        setStatus(zh ? '会议摘要已删除。' : 'Summary deleted.')
      } else {
        const ok = await window.yogurt.meetingData.deleteTranscript(id)
        if (!ok) {
          setStatus(zh ? '当前无法删除该 ASR 文本。' : 'Could not delete the transcript.')
          return
        }
        setStatus(zh ? 'ASR 转写文本已删除。' : 'Transcript deleted.')
      }
      setConfirm(undefined)
      await load()
    } catch {
      setStatus(zh ? '删除操作失败，请重试。' : 'Deletion failed. Try again.')
    } finally {
      setPending(undefined)
    }
  }

  const body = (
    <div className={standalone ? '' : 'settings-group settings-backup'} data-testid="meeting-data-manager">
      <p className={standalone ? 'trash-note' : 'settings-description'}>
        {zh
          ? `按会议单独清理原音频、AI 摘要或 ASR 转写文本（共 ${items?.length ?? 0} 场会议，原音频占用 ${formatBytes(totalAudio)}）。`
          : `Delete original audio, AI summaries, or ASR transcripts per meeting (${items?.length ?? 0} meetings, ${formatBytes(totalAudio)} of audio).`}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={zh ? '搜索会议名称…' : 'Search meetings…'}
          aria-label={zh ? '搜索会议名称' : 'Search meetings'}
          className="min-w-[180px] flex-1"
        />
        {([
          ['all', zh ? '全部' : 'All'],
          ['audio', zh ? '有音频' : 'Audio'],
          ['summary', zh ? '有摘要' : 'Summary'],
          ['transcript', zh ? '有转写' : 'Transcript'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className="workspace-button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {status && <p role="status" className="mt-2">{status}</p>}

      {items && filtered.length === 0 && (
        <p className="mt-3 text-muted">{zh ? '没有匹配的会议记录。' : 'No matching meetings.'}</p>
      )}

      <ul className="mt-3 grid gap-3">
        {filtered.map((m) => (
          <li key={m.id} className="rounded-lg border border-black/10 p-3 dark:border-white/10">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <button
                type="button"
                className="min-w-0 text-left font-medium hover:underline"
                onClick={() => openMeeting(m.id)}
              >
                {m.title || (zh ? '未命名会议' : 'Untitled meeting')}
              </button>
              <span className="text-xs text-muted">{formatDate(m.startedAt, zh)}</span>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              {([
                {
                  kind: 'audio' as const,
                  available: m.audioBytes > 0,
                  label: m.audioBytes > 0
                    ? (zh ? `原音频 ${formatBytes(m.audioBytes)}` : `Audio ${formatBytes(m.audioBytes)}`)
                    : (zh ? '无原音频' : 'No audio'),
                  action: zh ? '删除音频' : 'Delete audio',
                },
                {
                  kind: 'summary' as const,
                  available: m.summaryChars > 0,
                  label: m.summaryChars > 0
                    ? (zh ? `摘要 ${m.summaryChars} 字` : `Summary ${m.summaryChars} chars`)
                    : (zh ? '无摘要' : 'No summary'),
                  action: zh ? '删除摘要' : 'Delete summary',
                },
                {
                  kind: 'transcript' as const,
                  available: m.transcriptCount > 0,
                  label: m.transcriptCount > 0
                    ? (zh ? `ASR ${m.transcriptCount} 条` : `ASR ${m.transcriptCount} lines`)
                    : (zh ? '无转写' : 'No transcript'),
                  action: zh ? '删除转写' : 'Delete transcript',
                },
              ]).map((entry) => {
                const confirming = confirm?.id === m.id && confirm.kind === entry.kind
                const busy = m.busy || pending === `${m.id}:${entry.kind}`
                return (
                  <div key={entry.kind} className="flex items-center gap-1.5 rounded-md bg-black/5 px-2 py-1 dark:bg-white/5">
                    <span>{entry.label}</span>
                    {entry.available && (
                      confirming ? <>
                        <button
                          type="button"
                          className="workspace-button text-danger"
                          disabled={busy}
                          onClick={() => void remove(m.id, entry.kind)}
                        >
                          {zh ? '确认删除' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          className="workspace-button"
                          disabled={busy}
                          onClick={() => setConfirm(undefined)}
                        >
                          {zh ? '取消' : 'Cancel'}
                        </button>
                      </> : (
                        <button
                          type="button"
                          className="workspace-button"
                          disabled={busy}
                          onClick={() => setConfirm({ id: m.id, kind: entry.kind })}
                        >
                          {m.busy ? (zh ? '处理中' : 'Busy') : entry.action}
                        </button>
                      )
                    )}
                  </div>
                )
              })}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )

  if (standalone) return body
  return <>
    <h2 className="settings-section-heading">{zh ? '会议数据管理' : 'Meeting data manager'}</h2>
    {body}
  </>
}
