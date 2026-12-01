/**
 * The main-process stand-in for the renderer's AnalyserNode.
 *
 * The overlay's voice analyzer was written against Web Audio's byte spectrum
 * (Blackman window, magnitude scaled by 1/fftSize, decibels mapped from -90 to
 * -10 onto 0..255, no smoothing) and float time-domain samples. Producing the same
 * two views here lets the analyzer move unchanged, so the visualizer responds as
 * it did when the renderer held the microphone.
 */

const MIN_DECIBELS = -90
const MAX_DECIBELS = -10
const BLACKMAN_ALPHA = 0.16

/** About a 20 ms window at any rate: 512 bins at 16 kHz, 1024 at 44.1 or 48 kHz. */
export const chooseFftSize = (sampleRate: number): number => {
  let size = 256
  while (size < sampleRate / 50 && size < 2048) size *= 2
  return size
}

const createBlackmanWindow = (size: number): Float32Array => {
  const window = new Float32Array(size)
  const a0 = (1 - BLACKMAN_ALPHA) / 2
  const a1 = 0.5
  const a2 = BLACKMAN_ALPHA / 2
  for (let index = 0; index < size; index += 1) {
    const phase = (2 * Math.PI * index) / size
    window[index] = a0 - a1 * Math.cos(phase) + a2 * Math.cos(2 * phase)
  }
  return window
}

/** In-place iterative radix-2 FFT; `real` and `imaginary` must be a power-of-two length. */
const fft = (real: Float32Array, imaginary: Float32Array): void => {
  const size = real.length
  for (let index = 1, reversed = 0; index < size; index += 1) {
    let bit = size >> 1
    for (; reversed & bit; bit >>= 1) reversed ^= bit
    reversed ^= bit
    if (index < reversed) {
      const swapReal = real[index]!
      real[index] = real[reversed]!
      real[reversed] = swapReal
      const swapImaginary = imaginary[index]!
      imaginary[index] = imaginary[reversed]!
      imaginary[reversed] = swapImaginary
    }
  }
  for (let length = 2; length <= size; length <<= 1) {
    const angle = (-2 * Math.PI) / length
    const rootReal = Math.cos(angle)
    const rootImaginary = Math.sin(angle)
    for (let start = 0; start < size; start += length) {
      let twiddleReal = 1
      let twiddleImaginary = 0
      for (let offset = 0; offset < length / 2; offset += 1) {
        const even = start + offset
        const odd = even + length / 2
        const productReal = real[odd]! * twiddleReal - imaginary[odd]! * twiddleImaginary
        const productImaginary = real[odd]! * twiddleImaginary + imaginary[odd]! * twiddleReal
        real[odd] = real[even]! - productReal
        imaginary[odd] = imaginary[even]! - productImaginary
        real[even] = real[even]! + productReal
        imaginary[even] = imaginary[even]! + productImaginary
        const nextReal = twiddleReal * rootReal - twiddleImaginary * rootImaginary
        twiddleImaginary = twiddleReal * rootImaginary + twiddleImaginary * rootReal
        twiddleReal = nextReal
      }
    }
  }
}

export interface SpectrumFrame {
  timeDomain: Float32Array
  frequencyDomain: Uint8Array
}

export class PcmSpectrumAnalyser {
  public readonly fftSize: number
  private readonly ring: Float32Array
  private readonly window: Float32Array
  private readonly real: Float32Array
  private readonly imaginary: Float32Array
  private readonly timeDomain: Float32Array
  private readonly frequencyDomain: Uint8Array
  private writeIndex = 0

  public constructor(
    public readonly sampleRate: number,
    fftSize: number = chooseFftSize(sampleRate)
  ) {
    this.fftSize = fftSize
    this.ring = new Float32Array(fftSize)
    this.window = createBlackmanWindow(fftSize)
    this.real = new Float32Array(fftSize)
    this.imaginary = new Float32Array(fftSize)
    this.timeDomain = new Float32Array(fftSize)
    this.frequencyDomain = new Uint8Array(fftSize / 2)
  }

  /** Appends little-endian PCM16 mono samples; only the newest `fftSize` are kept. */
  public push(pcm: Buffer): void {
    const sampleCount = Math.floor(pcm.length / 2)
    for (let index = 0; index < sampleCount; index += 1) {
      this.ring[this.writeIndex] = pcm.readInt16LE(index * 2) / 32768
      this.writeIndex = (this.writeIndex + 1) % this.fftSize
    }
  }

  /** The newest window as the renderer's analyser would have reported it. */
  public analyse(): SpectrumFrame {
    for (let index = 0; index < this.fftSize; index += 1) {
      const sample = this.ring[(this.writeIndex + index) % this.fftSize]!
      this.timeDomain[index] = sample
      this.real[index] = sample * this.window[index]!
      this.imaginary[index] = 0
    }
    fft(this.real, this.imaginary)
    const scale = 1 / this.fftSize
    const range = 255 / (MAX_DECIBELS - MIN_DECIBELS)
    for (let bin = 0; bin < this.frequencyDomain.length; bin += 1) {
      const magnitude = Math.hypot(this.real[bin]!, this.imaginary[bin]!) * scale
      const decibels = magnitude > 0 ? 20 * Math.log10(magnitude) : -1000
      const scaled = (decibels - MIN_DECIBELS) * range
      this.frequencyDomain[bin] = Math.max(0, Math.min(255, Math.round(scaled)))
    }
    return { timeDomain: this.timeDomain, frequencyDomain: this.frequencyDomain }
  }
}
