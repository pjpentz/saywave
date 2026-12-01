import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import { CaptureService } from '../src/main/features/transcription/capture/CaptureService.ts'
import {
  createE2eFixturePermissionPort,
  E2eFixtureMicrophonePort
} from '../src/main/testing/E2eFixtureMicrophonePort.ts'

const pcm16MonoWav = (samples: number[], sampleRate = 16000): Buffer => {
  const data = Buffer.alloc(samples.length * 2)
  samples.forEach((sample, index) => data.writeInt16LE(sample, index * 2))
  const wav = Buffer.alloc(44 + data.length)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(sampleRate, 24)
  wav.writeUInt32LE(sampleRate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(data.length, 40)
  data.copy(wav, 44)
  return wav
}

/** A manual clock: each tick runs whatever the port scheduled next. */
const manualScheduler = (): {
  pending: Array<() => void>
  tick(): void
  setTimeout(callback: () => void, milliseconds: number): unknown
  clearTimeout(handle: unknown): void
} => ({
  pending: [],
  tick() {
    const next = this.pending.shift()
    next?.()
  },
  setTimeout(callback) {
    this.pending.push(callback)
    return callback
  },
  clearTimeout(handle) {
    this.pending = this.pending.filter((callback) => callback !== handle)
  }
})

const configFor = (wav: Buffer): { fixturePath: string; fixtureChecksum: string } => ({
  fixturePath: '/fixtures/known.wav',
  fixtureChecksum: createHash('sha256').update(wav).digest('hex')
})

test('a fixture launch records the verified WAV through the capture service, in order and complete', async () => {
  // 500 frames: one full 20 ms chunk of 320 frames plus a partial one.
  const samples = Array.from({ length: 500 }, (_, index) => index - 250)
  const wav = pcm16MonoWav(samples)
  const scheduler = manualScheduler()
  const microphone = new E2eFixtureMicrophonePort(configFor(wav), {
    readFile: () => wav,
    setTimeout: (callback, ms) => scheduler.setTimeout(callback, ms),
    clearTimeout: (handle) => scheduler.clearTimeout(handle)
  })
  const service = new CaptureService({
    microphone,
    permission: createE2eFixturePermissionPort(),
    now: () => 1234
  })

  assert.deepEqual(await service.start('session'), {
    status: 'live',
    startedAt: 1234,
    sampleRate: 16000
  })
  scheduler.tick()
  scheduler.tick()
  assert.equal(scheduler.pending.length, 0, 'delivery stops once the fixture is exhausted')

  const take = await service.stop('session')!
  assert.equal(take.inputLost, false)
  assert.equal(take.audioBytes, samples.length * 2)
  assert.deepEqual(
    take.wav.subarray(44),
    wav.subarray(44),
    'the take is the fixture, byte for byte'
  )
  assert.equal(take.wav.readUInt32LE(24), 16000)
})

test('a tampered or malformed fixture is refused before any audio flows', async () => {
  const wav = pcm16MonoWav([1, 2, 3])
  const handlers = {
    onAudio: () => assert.fail('no audio'),
    onInputLoss: () => undefined,
    onDefaultInputChanged: () => undefined
  }

  const tampered = new E2eFixtureMicrophonePort(configFor(wav), {
    readFile: () => Buffer.concat([wav, Buffer.from([0, 0])])
  })
  await assert.rejects(tampered.start(handlers), /checksum/)

  const stereo = pcm16MonoWav([1, 2, 3])
  stereo.writeUInt16LE(2, 22)
  const wrongFormat = new E2eFixtureMicrophonePort(configFor(stereo), { readFile: () => stereo })
  await assert.rejects(wrongFormat.start(handlers), /16 kHz mono PCM16/)

  const oversized = Buffer.alloc(1024 * 1024 + 1)
  const tooLarge = new E2eFixtureMicrophonePort(configFor(oversized), { readFile: () => oversized })
  await assert.rejects(tooLarge.start(handlers), /bounded payload size/)
})

test('stopping mid-fixture halts delivery, so a cancelled scenario leaves no audio behind', async () => {
  const wav = pcm16MonoWav(Array.from({ length: 1000 }, () => 7))
  const scheduler = manualScheduler()
  const microphone = new E2eFixtureMicrophonePort(configFor(wav), {
    readFile: () => wav,
    setTimeout: (callback, ms) => scheduler.setTimeout(callback, ms),
    clearTimeout: (handle) => scheduler.clearTimeout(handle)
  })
  const delivered: number[] = []
  await microphone.start({
    onAudio: (pcm) => delivered.push(pcm.length),
    onInputLoss: () => undefined,
    onDefaultInputChanged: () => undefined
  })
  scheduler.tick()
  assert.deepEqual(delivered, [640])
  await microphone.stop()
  assert.equal(scheduler.pending.length, 0)
  scheduler.tick()
  assert.deepEqual(delivered, [640], 'nothing arrives after stop')

  // The port is free for the next scenario in the same launch.
  await microphone.start({
    onAudio: (pcm) => delivered.push(pcm.length),
    onInputLoss: () => undefined,
    onDefaultInputChanged: () => undefined
  })
  scheduler.tick()
  assert.deepEqual(delivered, [640, 640])
})
