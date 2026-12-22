/**
 * Voice typing for the wall's on-screen keyboard: tap the mic, say "paper towels", and
 * it is typed where the caret is.
 *
 * The browser records; Jarvis on the tinybox transcribes (POST /api/stt, the same Whisper
 * model "Hey Jarvis" uses, with its spelling hints for the family's names). Nothing is
 * kept. PipeWire on the Pi lets this and the wake-word listener share the microphone.
 *
 * The parts without a browser -- when to stop listening, and how the words go into the
 * field -- are plain functions so they can be tested.
 */

import { jarvisUrl } from '../jarvis/JarvisPanel'
import { shouldCapitalize, typeText, type Edit } from './osk'

export interface Timing {
  /** Give up if nobody starts talking within this long. */
  noSpeechMs: number
  /** This much quiet after speech means they've finished. */
  endSilenceMs: number
  maxMs: number
  /** The quietest level (RMS of samples in -1..1) that can count as speech. */
  minLevel: number
  /** Speech is this many times the room's background level. */
  overFloor: number
}

export const TIMING: Timing = {
  noSpeechMs: 5000,
  endSilenceMs: 1500,
  maxMs: 15000,
  minLevel: 0.02,
  overFloor: 3,
}

export type Heard = 'waiting' | 'speaking' | 'done' | 'nothing'

/**
 * Decides when a recording is over from its loudness, fed every ~100 ms. The background
 * level is the quietest seen so far, so a humming fridge doesn't count as talking. It is
 * capped at minLevel: someone who starts talking the moment they tap gives no quiet to
 * learn from, and their own voice must not become the "background".
 */
export class SilenceDetector {
  private elapsed = 0
  private quiet = 0
  private floor = Infinity
  private spoke = false

  constructor(private t: Timing = TIMING) {}

  feed(level: number, dtMs: number): Heard {
    this.elapsed += dtMs
    this.floor = Math.min(this.floor, level, this.t.minLevel)
    const loud = level >= Math.max(this.t.minLevel, this.floor * this.t.overFloor)
    if (loud) {
      this.spoke = true
      this.quiet = 0
    } else {
      this.quiet += dtMs
    }
    if (!this.spoke) return this.elapsed >= this.t.noSpeechMs ? 'nothing' : 'waiting'
    if (this.quiet >= this.t.endSilenceMs || this.elapsed >= this.t.maxMs) return 'done'
    return 'speaking'
  }
}

/**
 * Whisper writes sentences: "Paper towels." A one-line box wants "Paper towels", so a lone
 * closing period goes. A question mark, or a period inside the text ("Dr. Low"), stays.
 */
export function tidy(text: string, multiline: boolean): string {
  let t = text.replace(/\s+/g, ' ').trim()
  if (!multiline && /^[^.]*\.$/.test(t)) t = t.slice(0, -1)
  return t
}

/** Put dictated words in at the caret, spaced from the words around them. The first letter
 *  is capitalised where the keyboard would capitalise it (an empty box, a new sentence);
 *  elsewhere Whisper's own casing stays, since lower-casing it would turn "Charlie" into
 *  "charlie". */
export function insertDictation(edit: Edit, text: string, multiline: boolean): Edit {
  let words = tidy(text, multiline)
  if (!words) return edit
  const before = edit.value.slice(0, Math.min(edit.start, edit.end))
  const after = edit.value.slice(Math.max(edit.start, edit.end))
  if (shouldCapitalize(edit)) words = words[0].toUpperCase() + words.slice(1)
  if (before && !/\s$/.test(before)) words = ' ' + words
  if (after && !/^[\s.,!?]/.test(after)) words += ' '
  return typeText(edit, words)
}

export interface Recording {
  /** Stop early and transcribe what was said so far. */
  stop(): void
  /** Stop and throw it away. */
  cancel(): void
  /** The words, or '' if nothing was said. Rejects if the mic or Jarvis failed. */
  text: Promise<string>
}

/** Listen until the speaker stops, then transcribe. `onHeard` reports progress. */
export function dictate(onHeard: (h: Heard) => void = () => {}, t: Timing = TIMING): Recording {
  let stopNow: () => void = () => {}
  let cancelled = false

  const text = (async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    })
    const ctx = new AudioContext()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 2048
    ctx.createMediaStreamSource(stream).connect(analyser)
    const samples = new Float32Array(analyser.fftSize)

    const recorder = new MediaRecorder(stream)
    const chunks: Blob[] = []
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    const stopped = new Promise<void>((resolve) => (recorder.onstop = () => resolve()))
    recorder.start()

    const detector = new SilenceDetector(t)
    // Typed wide on purpose: the timer below changes it, which TypeScript can't see.
    let result = 'waiting' as Heard
    await new Promise<void>((resolve) => {
      const every = 100
      const timer = window.setInterval(() => {
        analyser.getFloatTimeDomainData(samples)
        let sum = 0
        for (const s of samples) sum += s * s
        result = detector.feed(Math.sqrt(sum / samples.length), every)
        onHeard(result)
        if (result === 'done' || result === 'nothing') finish()
      }, every)
      const finish = () => {
        window.clearInterval(timer)
        resolve()
      }
      stopNow = () => {
        if (result === 'waiting') result = 'nothing'
        finish()
      }
    })

    recorder.stop()
    await stopped
    stream.getTracks().forEach((track) => track.stop())
    void ctx.close()
    if (cancelled || result === 'nothing' || !chunks.length) return ''

    const form = new FormData()
    form.append('audio', new Blob(chunks, { type: recorder.mimeType }), 'dictation.webm')
    const r = await fetch(`${jarvisUrl()}/api/stt`, { method: 'POST', body: form })
    if (!r.ok) throw new Error(`Jarvis answered ${r.status}`)
    return String((await r.json()).text ?? '')
  })()

  return {
    stop: () => stopNow(),
    cancel: () => {
      cancelled = true
      stopNow()
    },
    text,
  }
}
