import { describe, expect, it } from 'vitest'
import { chunkTranscript } from '../src/main/library/chunks'
import { enhance, enhancePrompt, transcriptText, type Llm } from '../src/main/notes/enhance'
import { meDisplayName } from '../src/main/settings'
import { toMarkdownFile, toPlainText, transcriptDoc, whoSaid } from '../src/shared/exportNotes'
import { docToMd } from '../src/shared/markdown'

describe('meDisplayName', () => {
  it('defaults to null when neither a custom name nor toggle is set', () => {
    expect(meDisplayName({}, 'Alex Mac')).toBeNull()
  })

  it('auto-enables when a custom name or nickname is saved', () => {
    expect(meDisplayName({ myName: '小王' }, 'Alex Mac')).toBe('小王')
  })

  it('respects explicit toggle on or off', () => {
    expect(meDisplayName({ useMyNameInNotes: true }, 'Alex Mac')).toBe('Alex Mac')
    expect(meDisplayName({ myName: '小王', useMyNameInNotes: false }, 'Alex Mac')).toBeNull()
  })
})

describe('owner display name across transcript, summary, export, and chunks', () => {
  const segs = [
    { id: 1, meetingId: 'm1', track: 'me' as const, startMs: 0, endMs: 1000, text: '我来负责接口联调。', speaker: null },
    { id: 2, meetingId: 'm1', track: 'them' as const, startMs: 2000, endMs: 3000, text: '好的，我周五前发你文档。', speaker: '张三' },
  ]

  it('uses custom owner name in transcriptText and enhancePrompt', async () => {
    expect(transcriptText(segs, '小王')).toBe('小王: 我来负责接口联调。\n张三: 好的，我周五前发你文档。')
    const p = enhancePrompt({
      title: '周会',
      attendees: [{ name: '小王', email: null }, { name: '张三', email: null }],
      mine: '',
      transcript: transcriptText(segs, '小王'),
      language: 'Chinese',
      me: '小王',
      ownerSpeaker: '小王',
    })
    expect(p).toContain('"小王" is the person who recorded it')
    expect(p).toContain('"**小王:**"')
    expect(p).toContain('never as "You" or "you"')

    const prompts: string[] = []
    const llm: Llm = {
      contextSize: 32_000,
      count: async (texts) => texts.map((t) => t.length),
      chat: async (prompt) => {
        prompts.push(prompt)
        return '## 进展\n- **小王**负责接口联调。\n\n## Next steps\n- **小王:** 完成接口联调'
      },
    }
    const out = await enhance({
      meeting: { title: '周会', attendees: [{ name: '张三', email: null }] },
      mine: '',
      segments: segs,
      language: 'zh',
      me: '小王',
      ownerSpeaker: '小王',
    }, llm, () => {})
    expect(prompts[0]).toContain('小王: 我来负责接口联调。')
    expect(out).toContain('**小王**')
  })

  it('uses custom owner name in transcriptDoc, toMarkdownFile, and chunkTranscript', () => {
    expect(whoSaid(segs[0], '小王')).toBe('小王')
    expect(toPlainText(docToMd(transcriptDoc(segs, { me: '小王' })))).toContain('小王 (0:00)')
    const md = toMarkdownFile(
      { id: 'm1', title: '周会', startedAt: 1_700_000_000_000, endedAt: 1_700_000_600_000, eventId: null, app: null, attendees: [{ name: '张三', email: null }], state: 'done', language: 'zh', titleSource: 'user' },
      '## 纪要\n- **小王**负责联调。',
      segs,
      { me: '小王' },
    )
    expect(md).toContain('**小王** (0:00)')
    expect(chunkTranscript(segs, '小王')).toEqual([{
      startMs: 0,
      endMs: 3000,
      text: '小王: 我来负责接口联调。\n张三: 好的，我周五前发你文档。',
      speakers: ['小王', '张三'],
    }])
  })
})
