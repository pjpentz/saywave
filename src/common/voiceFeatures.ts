/**
 * The small, style-neutral description of the user's voice that every
 * visualizer reads. Keeping this semantic (instead of exposing FFT bins to
 * renderers) gives all styles the same response grammar while letting each
 * one express it through its own visual metaphor.
 */
export interface VoiceFeatures {
  /** Adaptive, noise-gated speech envelope, 0..1. */
  level: number
  /** Short peak hold, useful for accents without making the whole image jump. */
  peak: number
  /** Brief decaying syllable-onset impulse, 0..1. */
  onset: number
  /** Increments exactly once per detected onset. */
  onsetSerial: number
  /** Hysteretic voice activity; renderers must not write voice history when false. */
  speechActive: boolean
  /** Relative energy in three broad speech bands. Together they sum to 1. */
  low: number
  mid: number
  high: number
}

export const SILENT_VOICE_FEATURES: VoiceFeatures = {
  level: 0,
  peak: 0,
  onset: 0,
  onsetSerial: 0,
  speechActive: false,
  low: 0.25,
  mid: 0.55,
  high: 0.2
}

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value))
const expFollow = (current: number, target: number, dt: number, seconds: number): number =>
  current + (target - current) * (1 - Math.exp(-dt / seconds))

/**
 * Adaptive microphone analysis for visual feedback. Audio transcription still
 * receives the untouched MediaStream; this only shapes the recording UI.
 */
export class VoiceFeatureAnalyzer {
  private envelope = 0
  private peak = 0
  private onset = 0
  private onsetSerial = 0
  private previousTarget = 0
  private previousSpectrum: Float32Array | null = null
  private noiseSpectrum: Float32Array | null = null
  private noiseSpectrumInitialized = false
  private noiseFloorDb = -56
  private noiseFloorInitialized = false
  private speechCeilingDb = -24
  private speechActive = false
  private speechCandidateSeconds = 0
  private silenceSeconds = 0
  private onsetCooldown = 0
  private low = SILENT_VOICE_FEATURES.low
  private mid = SILENT_VOICE_FEATURES.mid
  private high = SILENT_VOICE_FEATURES.high

  resetTransient(): void {
    this.envelope = 0
    this.peak = 0
    this.onset = 0
    this.previousTarget = 0
    this.speechActive = false
    this.speechCandidateSeconds = 0
    this.silenceSeconds = 0
    this.onsetCooldown = 0
  }

  analyze(
    timeDomain: Float32Array,
    frequencyDomain: Uint8Array,
    sampleRate: number,
    dt: number
  ): VoiceFeatures {
    const safeDt = Math.max(1 / 240, Math.min(0.1, dt))
    let squareSum = 0
    let mean = 0
    for (let i = 0; i < timeDomain.length; i++) mean += timeDomain[i]
    mean /= Math.max(1, timeDomain.length)
    for (let i = 0; i < timeDomain.length; i++) {
      const centered = timeDomain[i] - mean
      squareSum += centered * centered
    }
    const rms = Math.sqrt(squareSum / Math.max(1, timeDomain.length))
    const rawDb = Math.max(-90, 20 * Math.log10(Math.max(rms, 0.00001)))

    // Follow quieter observations quickly and louder ambient floors slowly.
    // Speech therefore cannot immediately recalibrate itself into silence.
    // Ignore the analyser's all-zero startup frames. Treating digital silence
    // as the room floor made the first real appliance hum look like speech.
    if (!this.noiseFloorInitialized && rawDb > -82) {
      this.noiseFloorDb = Math.max(-72, Math.min(-32, rawDb))
      this.noiseFloorInitialized = true
    } else if (this.noiseFloorInitialized) {
      const floorTarget =
        rawDb < this.noiseFloorDb
          ? rawDb
          : this.speechActive
            ? this.noiseFloorDb
            : Math.min(rawDb, this.noiseFloorDb + 3)
      const floorSeconds = floorTarget < this.noiseFloorDb ? 0.35 : 6
      this.noiseFloorDb = Math.max(
        -72,
        Math.min(-32, expFollow(this.noiseFloorDb, floorTarget, safeDt, floorSeconds))
      )
    }

    // Follow the user's strong speech level with generous headroom. Moving up
    // quickly avoids clipping loud microphones; moving down slowly lets quiet
    // microphones become expressive without pumping between words.
    const aboveFloorDb = this.noiseFloorInitialized ? rawDb - this.noiseFloorDb : 0
    if (aboveFloorDb > 8) {
      const ceilingTarget = Math.max(-40, Math.min(-8, rawDb + 4))
      this.speechCeilingDb = expFollow(
        this.speechCeilingDb,
        ceilingTarget,
        safeDt,
        ceilingTarget > this.speechCeilingDb ? 0.25 : 4
      )
    }

    // A soft knee avoids the old 10x jump at a fixed integer threshold.
    const gateDb = this.noiseFloorDb + 5
    const ceilingDb = Math.max(gateDb + 18, this.speechCeilingDb)
    const normalized = this.noiseFloorInitialized
      ? clamp01((rawDb - gateDb) / (ceilingDb - gateDb))
      : 0
    const knee = clamp01(normalized / 0.14)
    let target = normalized * knee * knee * (3 - 2 * knee)

    const binHz = sampleRate / (frequencyDomain.length * 2)
    let lowPower = 0
    let lowBins = 0
    let midPower = 0
    let midBins = 0
    let highPower = 0
    let highBins = 0
    let positiveFlux = 0
    let fluxBins = 0
    let speechMagnitude = 0
    let speechLogMagnitude = 0
    let spectralExcess = 0
    let spectralNoise = 0
    if (!this.previousSpectrum || this.previousSpectrum.length !== frequencyDomain.length) {
      this.previousSpectrum = new Float32Array(frequencyDomain.length)
    }
    if (!this.noiseSpectrum || this.noiseSpectrum.length !== frequencyDomain.length) {
      this.noiseSpectrum = new Float32Array(frequencyDomain.length)
      this.noiseSpectrumInitialized = false
    }
    const seedNoiseSpectrum = !this.noiseSpectrumInitialized && rawDb > -82
    for (let i = 0; i < frequencyDomain.length; i++) {
      const frequency = i * binHz
      const magnitude = frequencyDomain[i] / 255
      const power = magnitude * magnitude
      if (frequency >= 85 && frequency < 350) {
        lowPower += power
        lowBins++
      } else if (frequency < 2000 && frequency >= 350) {
        midPower += power
        midBins++
      } else if (frequency >= 2000 && frequency < 5000) {
        highPower += power
        highBins++
      }
      if (frequency >= 85 && frequency < 5000) {
        positiveFlux += Math.max(0, magnitude - this.previousSpectrum[i])
        const noiseMagnitude = seedNoiseSpectrum ? magnitude : this.noiseSpectrum[i]
        spectralExcess += Math.max(0, magnitude - noiseMagnitude - 0.008)
        spectralNoise += noiseMagnitude
        speechMagnitude += magnitude
        speechLogMagnitude += Math.log(Math.max(0.001, magnitude))
        fluxBins++
      }
      this.previousSpectrum[i] = magnitude
      if (seedNoiseSpectrum) this.noiseSpectrum[i] = magnitude
    }
    if (seedNoiseSpectrum) this.noiseSpectrumInitialized = true

    const lowEnergy = lowPower / Math.max(1, lowBins)
    const midEnergy = midPower / Math.max(1, midBins)
    const highEnergy = highPower / Math.max(1, highBins)
    const bandTotal = lowEnergy + midEnergy + highEnergy
    const midHighShare = bandTotal > 0.0001 ? (midEnergy + highEnergy) / bandTotal : 0
    const meanSpeechMagnitude = speechMagnitude / Math.max(1, fluxBins)
    const spectralFlatness =
      meanSpeechMagnitude > 0.001
        ? Math.exp(speechLogMagnitude / Math.max(1, fluxBins)) / meanSpeechMagnitude
        : 1
    const normalizedFlux = positiveFlux / Math.max(0.02 * fluxBins, speechMagnitude)
    const excessRatio = spectralExcess / Math.max(0.015 * fluxBins, spectralNoise)
    const rise = Math.max(0, target - this.previousTarget)

    // Stationary white noise is spectrally flat; refrigerator hum is heavily
    // low-band weighted. Speech and whispers retain vocal-tract shape and
    // frame-to-frame modulation even when their overall level is quiet.
    const voiceShape = midHighShare >= 0.12 && spectralFlatness <= 0.92
    const spectralSupport = excessRatio >= 0.08
    const changingLikeSpeech = rise >= 0.01 || (normalizedFlux >= 0.008 && spectralFlatness <= 0.82)
    const voiceSupport = voiceShape && spectralSupport
    const voiceEvidence = voiceSupport && (changingLikeSpeech || this.speechActive)

    // Spectral contrast against the learned room profile rescues whispers
    // that sit only a few dB above the broadband RMS floor.
    if (voiceSupport) target = Math.max(target, Math.min(0.58, excessRatio * 0.55))

    if (target > 0.04 && bandTotal > 0.0001) {
      this.low = expFollow(this.low, lowEnergy / bandTotal, safeDt, 0.12)
      this.mid = expFollow(this.mid, midEnergy / bandTotal, safeDt, 0.12)
      this.high = expFollow(this.high, highEnergy / bandTotal, safeDt, 0.12)
      const balanceTotal = this.low + this.mid + this.high
      this.low /= balanceTotal
      this.mid /= balanceTotal
      this.high /= balanceTotal
    }

    const attackSeconds = 0.035
    const releaseSeconds = target > 0.02 ? 0.14 : 0.09
    this.envelope = expFollow(
      this.envelope,
      target,
      safeDt,
      target > this.envelope ? attackSeconds : releaseSeconds
    )

    if (!this.speechActive) {
      if (target >= 0.055 && voiceEvidence) this.speechCandidateSeconds += safeDt
      else this.speechCandidateSeconds = Math.max(0, this.speechCandidateSeconds - safeDt * 0.5)
      if (this.speechCandidateSeconds >= 0.025) {
        this.speechActive = true
        this.speechCandidateSeconds = 0
        this.silenceSeconds = 0
      }
    } else if (this.speechActive) {
      if (!voiceSupport || target < 0.035) this.silenceSeconds += safeDt
      else this.silenceSeconds = 0
      if (this.silenceSeconds >= 0.16) this.speechActive = false
    }

    this.onsetCooldown = Math.max(0, this.onsetCooldown - safeDt)
    this.onset *= Math.exp(-safeDt / 0.1)
    const flux = positiveFlux / Math.max(1, fluxBins)
    const onsetStrength = clamp01(rise * 5.5 + flux * 3.2)
    if (voiceEvidence && target >= 0.08 && onsetStrength >= 0.14 && this.onsetCooldown === 0) {
      this.onset = Math.max(this.onset, onsetStrength)
      this.onsetSerial++
      this.onsetCooldown = 0.075
    }
    this.previousTarget = target

    // Learn stationary ambience only while speech is closed. Non-speech
    // shapes (flat hiss and low hum) are absorbed quickly; possible whispers
    // are learned slowly so the gate has time to open first.
    if (!this.speechActive && this.noiseSpectrumInitialized) {
      const upwardSeconds = voiceShape && changingLikeSpeech ? 3.5 : 0.65
      for (let i = 0; i < frequencyDomain.length; i++) {
        const magnitude = frequencyDomain[i] / 255
        this.noiseSpectrum[i] = expFollow(
          this.noiseSpectrum[i],
          magnitude,
          safeDt,
          magnitude < this.noiseSpectrum[i] ? 0.22 : upwardSeconds
        )
      }
    }

    this.peak = Math.max(this.envelope, this.peak * Math.exp(-safeDt / 0.65))

    return {
      level: this.speechActive ? clamp01(this.envelope) : 0,
      peak: this.speechActive ? clamp01(this.peak) : 0,
      onset: this.speechActive ? clamp01(this.onset) : 0,
      onsetSerial: this.onsetSerial,
      speechActive: this.speechActive,
      low: clamp01(this.low),
      mid: clamp01(this.mid),
      high: clamp01(this.high)
    }
  }
}
