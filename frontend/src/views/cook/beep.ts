let audio: AudioContext | null = null

/** Browsers only allow sound after a tap, so call this from one (starting a timer). After a
 *  reload there may not have been one yet: then the timer only flashes. */
export function unlockAudio() {
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') void audio.resume().catch(() => {})
  } catch {
    /* no audio on this device */
  }
}

/** Three short pips. */
export function beep() {
  unlockAudio()
  if (!audio || audio.state !== 'running') return
  for (const offset of [0, 0.22, 0.44]) {
    const at = audio.currentTime + offset
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    tone.frequency.value = 880
    // Ramped at both ends: a square edge clicks.
    volume.gain.setValueAtTime(0, at)
    volume.gain.linearRampToValueAtTime(0.5, at + 0.01)
    volume.gain.setValueAtTime(0.5, at + 0.13)
    volume.gain.linearRampToValueAtTime(0, at + 0.15)
    tone.connect(volume).connect(audio.destination)
    tone.start(at)
    tone.stop(at + 0.16)
  }
}
