type Timing = { start_time?: number, end_time?: number }
type Result = Timing & { type?: string, alternatives?: { content: string, speaker?: string }[] }
export type Transcript = {
  metadata: Timing & { transcript: string }
  results?: Result[]
}

const pauseSeconds = 0.9
const sentenceEnd = /[。！？!?]/
const attached = /[、。，．！？!?」』）】〉》…]/

// Track only the last confirmed boundary. Partial hypotheses can be replaced in full.
export class CaptionFormatter {
  private lastEnd?: number
  private lastSpeaker?: string
  private nextLine: boolean

  constructor(history: string) {
    this.nextLine = !!history && !history.endsWith('\n')
  }

  format({metadata, results = []}: Transcript, final: boolean) {
    const text = metadata.transcript
    if (!text.trim()) return ''

    // Use word timings for pauses inside a segment, keeping the API's formatted text.
    const pauses = new Set<number>()
    const turns = new Set<number>()
    let speaker = this.lastSpeaker
    let end: number | undefined
    let offset = 0
    for (const result of results) {
      const alternative = result.alternatives?.[0]
      const word = alternative?.content
      if (!word) continue
      const index = text.indexOf(word, offset)
      if (index < 0) continue
      const label = alternative.speaker
      if (label && label !== 'UU' && result.type !== 'punctuation' && !attached.test(word[0])) {
        if (speaker && speaker !== label) turns.add(index)
        speaker = label
      }
      const previousEnd = end ?? this.lastEnd
      if (previousEnd != null && result.start_time != null && result.start_time - previousEnd >= pauseSeconds) {
        pauses.add(index)
      }
      offset = index + word.length
      end = result.end_time ?? end
    }

    let breakBefore = this.nextLine || (this.lastEnd != null && metadata.start_time != null
      && metadata.start_time - this.lastEnd >= pauseSeconds)
    let output = ''
    let index = 0
    for (const char of text) {
      const changedSpeaker = turns.has(index)
      if (changedSpeaker || pauses.has(index)) breakBefore = true
      index += char.length
      if (breakBefore && /[ \t]/.test(char)) continue
      if (breakBefore && !attached.test(char)) {
        if (char !== '\n') output += changedSpeaker ? '\n\n' : '\n'
        breakBefore = false
      }
      output += char
      if (sentenceEnd.test(char)) breakBefore = true
    }
    if (final) {
      this.lastSpeaker = speaker
      this.nextLine = breakBefore
      this.lastEnd = end ?? metadata.end_time
    }
    return output
  }
}
