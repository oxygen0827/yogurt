import { describe, expect, it } from 'vitest'
import { createHotwordLearner, extractCorrection } from '../src/main/hotwords'
import type { JargonCorrection } from '../src/shared/jargon'

describe('extractCorrection', () => {
  it('extracts a Chinese inline replacement', () => {
    expect(extractCorrection('讨论了多少袁绍红的方案', '讨论了多少少红颜的方案')).toEqual({
      wrong: '袁绍红',
      right: '少红颜',
      prefix: '讨论了多少',
      suffix: '的方案',
    })
  })

  it('expands partial ASCII edits to full word boundaries', () => {
    expect(extractCorrection('We use whispar for ASR', 'We use whisper for ASR')).toEqual({
      wrong: 'whispar',
      right: 'whisper',
      prefix: 'We use ',
      suffix: ' for ASR',
    })
  })

  it('ignores pure insertions, deletions, multi-line edits, and markdown syntax', () => {
    expect(extractCorrection('讨论少红', '讨论少红颜')).toBeNull()
    expect(extractCorrection('讨论少红颜', '讨论')).toBeNull()
    expect(extractCorrection('第一行\n第二行', '第一行\n修改\n第二行')).toBeNull()
    expect(extractCorrection('## 标题', '## **标题**')).toBeNull()
  })
})

describe('createHotwordLearner', () => {
  it('learns a correction and hotword, and refines incremental autosave edits', () => {
    let jargon: string[] = []
    let corrections: JargonCorrection[] = []
    const learner = createHotwordLearner({
      getJargon: () => jargon,
      setJargon: (next) => { jargon = next },
      getCorrections: () => corrections,
      setCorrections: (next) => { corrections = next },
    })

    // First 1s autosave fires mid-word ("少宏")
    expect(learner.learn('m1', 'enhanced', '讨论多少袁绍红的方案', '讨论多少少宏的方案', 1000)).toEqual({
      wrong: '袁绍红',
      right: '少宏',
    })
    expect(jargon).toEqual(['少宏'])
    expect(corrections).toEqual([{ wrong: '袁绍红', right: '少宏' }])

    // Second 1s autosave finishes the word ("少红颜") -> refines instead of adding "少宏"
    expect(learner.learn('m1', 'enhanced', '讨论多少少宏的方案', '讨论多少少红颜的方案', 2500)).toEqual({
      wrong: '袁绍红',
      right: '少红颜',
    })
    expect(jargon).toEqual(['少红颜'])
    expect(corrections).toEqual([{ wrong: '袁绍红', right: '少红颜' }])
  })
})
