import { addCorrection, addTerm, type JargonCorrection } from '../shared/jargon'
import type { NoteSide } from '../shared/types'

const MAX_EDIT_SPAN = 24
const REFINE_WINDOW_MS = 30_000
const ASCII_WORD = /[A-Za-z0-9_-]/
const MARKDOWN_SYNTAX = /[\r\n#*`[\]|>~]/
const HAS_CONTENT = /[\p{L}\p{N}]/u

export type ExtractedCorrection = { wrong: string; right: string; prefix: string; suffix: string }

function validSpan(s: string, minLen: number): boolean {
  if (s.length < minLen || s.length > MAX_EDIT_SPAN) return false
  if (MARKDOWN_SYNTAX.test(s) || !HAS_CONTENT.test(s)) return false
  return (s.match(/\s+/g)?.length ?? 0) <= 3
}

/**
 * Extract a single inline word/phrase replacement between `before` and `after`.
 * Returns null for multi-line edits, pure insertions/deletions, or sentence rewrites.
 */
export function extractCorrection(before: string, after: string): ExtractedCorrection | null {
  if (!before || !after || before === after) return null
  const minLen = Math.min(before.length, after.length)
  let prefixLen = 0
  while (prefixLen < minLen && before[prefixLen] === after[prefixLen]) prefixLen++
  let suffixLen = 0
  while (suffixLen < minLen - prefixLen && before[before.length - 1 - suffixLen] === after[after.length - 1 - suffixLen]) {
    suffixLen++
  }

  // Expand across partial ASCII words so `whispar` -> `whisper` captures the full token.
  while (prefixLen > 0 && ASCII_WORD.test(before[prefixLen - 1])) prefixLen--
  while (suffixLen > 0 && ASCII_WORD.test(before[before.length - suffixLen])) suffixLen--

  const prefix = before.slice(0, prefixLen)
  const suffix = suffixLen ? before.slice(before.length - suffixLen) : ''
  const wrong = before.slice(prefixLen, before.length - suffixLen).trim()
  const right = after.slice(prefixLen, after.length - suffixLen).trim()

  if (!validSpan(wrong, 1) || !validSpan(right, 2) || wrong === right) return null
  return { wrong, right, prefix, suffix }
}

type RecentEdit = ExtractedCorrection & { addedJargon: boolean; at: number }

/**
 * Learns hotwords and ASR correction rules from manual edits in notes/summaries.
 * Handles 1-second autosave increments by refining an in-progress edit at the same spot.
 */
export function createHotwordLearner(o: {
  getJargon: () => string[]
  setJargon: (next: string[]) => void
  getCorrections: () => JargonCorrection[]
  setCorrections: (next: JargonCorrection[]) => void
}) {
  const recent = new Map<string, RecentEdit>()

  return {
    learn(meetingId: string, side: NoteSide, before: string, after: string, now = Date.now()): JargonCorrection | null {
      const key = `${meetingId}:${side}`
      const prev = recent.get(key)
      if (prev && now - prev.at <= REFINE_WINDOW_MS && after.startsWith(prev.prefix) && after.endsWith(prev.suffix) &&
          after.length >= prev.prefix.length + prev.suffix.length) {
        const refined = after.slice(prev.prefix.length, after.length - prev.suffix.length).trim()
        if (validSpan(refined, 2) && refined !== prev.wrong) {
          if (refined === prev.right) return null
          const rule = { wrong: prev.wrong, right: refined }
          o.setCorrections(addCorrection(o.getCorrections(), rule))
          const jargon = o.getJargon()
          const nextJargon = prev.addedJargon
            ? addTerm(jargon.filter((x) => x !== prev.right), refined)
            : addTerm(jargon, refined)
          if (nextJargon !== jargon) o.setJargon(nextJargon)
          recent.set(key, { ...prev, right: refined, at: now })
          return rule
        }
      }

      const extracted = extractCorrection(before, after)
      if (!extracted) {
        recent.delete(key)
        return null
      }
      const rule = { wrong: extracted.wrong, right: extracted.right }
      o.setCorrections(addCorrection(o.getCorrections(), rule))
      const jargon = o.getJargon()
      const nextJargon = addTerm(jargon, extracted.right)
      const addedJargon = nextJargon !== jargon
      if (addedJargon) o.setJargon(nextJargon)
      recent.set(key, { ...extracted, addedJargon, at: now })
      return rule
    },
  }
}
