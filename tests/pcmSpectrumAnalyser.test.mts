import assert from 'node:assert/strict'
import test from 'node:test'

import {
  chooseFftSize,
  PcmSpectrumAnalyser
} from '../src/main/features/transcription/capture/PcmSpectrumAnalyser.ts'

const tone = (sampleRate: number, frequency: number, amplitude: number, frames: number): Buffer => {
  const pcm = Buffer.alloc(frames * 2)
  for (let frame = 0; frame < frames; frame += 1) {
    const sample = amplitude * Math.sin((2 * Math.PI * frequency * frame) / sampleRate)
    pcm.writeInt16LE(Math.round(sample * 32767), frame * 2)
  }
  return pcm
}

test('the window is about 20 ms at the rates the capture unit can deliver', () => {
  assert.equal(chooseFftSize(16000), 512)
  assert.equal(chooseFftSize(44100), 1024)
  assert.equal(chooseFftSize(48000), 1024)
})

// A wrong bin mapping would put speech energy in the wrong band and the visualizer would
// colour and pulse for the wrong reasons; a wrong time-domain scale would gate speech off.
test('a tone lands in its frequency bin and the time-domain view keeps its amplitude', () => {
  const sampleRate = 16000
  const analyser = new PcmSpectrumAnalyser(sampleRate)
  analyser.push(tone(sampleRate, 1000, 0.5, 2048))
  const { timeDomain, frequencyDomain } = analyser.analyse()

  const expectedBin = Math.round(1000 / (sampleRate / analyser.fftSize))
  let peakBin = 0
  for (let bin = 1; bin < frequencyDomain.length; bin += 1) {
    if (frequencyDomain[bin]! > frequencyDomain[peakBin]!) peakBin = bin
  }
  assert.equal(peakBin, expectedBin)
  assert.ok(frequencyDomain[peakBin]! > 150, `peak byte ${frequencyDomain[peakBin]} is too low`)
  assert.ok(frequencyDomain[expectedBin * 3]! < frequencyDomain[peakBin]! - 100)

  const rms = Math.sqrt(
    timeDomain.reduce((total, sample) => total + sample * sample, 0) / timeDomain.length
  )
  assert.ok(Math.abs(rms - 0.5 / Math.SQRT2) < 0.02, `rms ${rms}`)
  assert.equal(frequencyDomain.length, analyser.fftSize / 2)
})

test('silence reports the floor in both views rather than stale audio', () => {
  const analyser = new PcmSpectrumAnalyser(16000)
  analyser.push(tone(16000, 440, 0.9, 512))
  analyser.push(Buffer.alloc(1024))
  const { timeDomain, frequencyDomain } = analyser.analyse()
  assert.ok(timeDomain.every((sample) => sample === 0))
  assert.ok(frequencyDomain.every((byte) => byte === 0))
})
