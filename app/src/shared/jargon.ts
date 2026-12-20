/** Personal jargon: names, products and acronyms the person wants spelled right in every meeting (Settings → Language) */

/** long enough for a product name with a word or two after it */
export const MAX_TERM = 50
/** whisper reads only a few of them; the notes get all, so the list stays a size the notes can carry */
export const MAX_TERMS = 100

const clean = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, MAX_TERM).trim()

/** the list with one more term, or the same list: blank, already there (whatever its case) or full */
export function addTerm(list: string[], term: string): string[] {
  const t = clean(term)
  if (!t || list.length >= MAX_TERMS || list.some((x) => x.toLowerCase() === t.toLowerCase())) return list
  return [...list, t]
}

/** what was saved or sent, made safe: strings only, each once, at most MAX_TERMS */
export function cleanJargon(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return v.reduce<string[]>((list, x) => (typeof x === 'string' ? addTerm(list, x) : list), [])
}

/** A learned or manual ASR correction rule: misheard text -> intended hotword. */
export type JargonCorrection = { wrong: string; right: string }

export const MAX_CORRECTIONS = 200

const normalizeCorrection = (rule: Partial<JargonCorrection>): JargonCorrection | null => {
  if (typeof rule.wrong !== 'string' || typeof rule.right !== 'string') return null
  const wrong = clean(rule.wrong)
  const right = clean(rule.right)
  if (!wrong || !right || wrong === right) return null
  return { wrong, right }
}

const sameWrong = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Add or update a correction rule, keeping at most MAX_CORRECTIONS most recent rules. */
export function addCorrection(list: JargonCorrection[], rule: JargonCorrection): JargonCorrection[] {
  const next = normalizeCorrection(rule)
  if (!next) return list
  const idx = list.findIndex((x) => sameWrong(x.wrong, next.wrong))
  if (idx !== -1) {
    if (list[idx].wrong === next.wrong && list[idx].right === next.right) return list
    const updated = [...list]
    updated[idx] = next
    return updated
  }
  const appended = [...list, next]
  return appended.length > MAX_CORRECTIONS ? appended.slice(appended.length - MAX_CORRECTIONS) : appended
}

export function removeCorrection(list: JargonCorrection[], rule: Pick<JargonCorrection, 'wrong' | 'right'>): JargonCorrection[] {
  return list.filter((x) => !(x.wrong === rule.wrong && x.right === rule.right))
}

export function cleanCorrections(v: unknown): JargonCorrection[] {
  if (!Array.isArray(v)) return []
  return v.reduce<JargonCorrection[]>((list, x) => {
    if (!x || typeof x !== 'object') return list
    return addCorrection(list, x as JargonCorrection)
  }, [])
}

/** Parse a Settings input into either a plain hotword or a `wrong -> right` correction rule. */
export function parseJargonEntry(input: string): { kind: 'term'; term: string } | { kind: 'correction'; wrong: string; right: string } | null {
  const arrow = /^(.+?)\s*(?:->|=>|→)\s*(.+)$/.exec(input)
  if (arrow) {
    const rule = normalizeCorrection({ wrong: arrow[1], right: arrow[2] })
    return rule ? { kind: 'correction', ...rule } : null
  }
  const term = clean(input)
  return term ? { kind: 'term', term } : null
}
