import assert from 'node:assert/strict'
import test from 'node:test'

import { claimSessionAudioBlob } from '../src/main/features/transcription/AudioSessionFiles.ts'
import { shouldUseMainCapture } from '../src/main/features/transcription/capture/CaptureLaunchPolicy.ts'
import { CaptureService } from '../src/main/features/transcription/capture/CaptureService.ts'
import type {
  MicrophoneCaptureHandlers,
  MicrophoneCapturePort,
  MicrophonePermissionPort,
  MicrophonePermissionStatus
} from '../src/main/features/transcription/capture/MicrophoneCapturePort.ts'

class FakeMicrophonePort implements MicrophoneCapturePort {
  public calls: string[] = []
  public handlers: MicrophoneCaptureHandlers | null = null
  public sampleRate = 16000
  public failStart = false
  public failStop = false
  private releaseStart: (() => void) | null = null
  private releaseStop: (() => void) | null = null

  public constructor(private readonly options: { holdStart?: boolean; holdStop?: boolean } = {}) {}

  public async prepare(): Promise<void> {
    this.calls.push('prepare')
  }

  public async start(handlers: MicrophoneCaptureHandlers): Promise<{ sampleRate: number }> {
    this.calls.push('start')
    if (this.failStart) throw new Error('device refused')
    this.handlers = handlers
    if (this.options.holdStart) {
      await new Promise<void>((resolve) => {
        this.releaseStart = resolve
      })
    }
    return { sampleRate: this.sampleRate }
  }

  public async stop(): Promise<void> {
    this.calls.push('stop')
    if (this.failStop) throw new Error('unit refused to stop')
    if (this.options.holdStop) {
      await new Promise<void>((resolve) => {
        this.releaseStop = resolve
      })
    }
    this.handlers = null
  }

  public dispose(): void {
    this.calls.push('dispose')
  }

  public finishStart(): void {
    this.releaseStart?.()
  }

  /** Delivers the buffers still in flight, then lets stop resolve, as the native queue does. */
  public drain(...late: Buffer[]): void {
    for (const pcm of late) this.handlers?.onAudio(pcm)
    this.releaseStop?.()
  }

  public deliver(pcm: Buffer): void {
    this.handlers?.onAudio(pcm)
  }
}

const permissionPort = (
  status: MicrophonePermissionStatus,
  grant = false
): MicrophonePermissionPort & { requests: number } => ({
  requests: 0,
  getStatus: () => status,
  async request() {
    this.requests += 1
    status = grant ? 'granted' : 'denied'
    return grant
  }
})

const pcm = (frames: number, value = 1000): Buffer => {
  const buffer = Buffer.alloc(frames * 2)
  for (let frame = 0; frame < frames; frame += 1) buffer.writeInt16LE(value, frame * 2)
  return buffer
}

const flush = async (): Promise<void> => {
  for (let index = 0; index < 4; index += 1) await Promise.resolve()
}

test('a denied or restricted microphone fails with the blocked code and never touches the device', async () => {
  for (const status of ['denied', 'restricted'] as const) {
    const microphone = new FakeMicrophonePort()
    const service = new CaptureService({ microphone, permission: permissionPort(status) })
    assert.deepEqual(await service.start('session'), {
      status: 'failed',
      code: 'MICROPHONE_BLOCKED'
    })
    assert.deepEqual(microphone.calls, [])
  }
})

test('an undecided microphone is asked once and records when the user allows it', async () => {
  const microphone = new FakeMicrophonePort()
  const permission = permissionPort('not-determined', true)
  const service = new CaptureService({ microphone, permission, now: () => 5000 })
  const result = await service.start('session')
  assert.equal(permission.requests, 1)
  assert.deepEqual(result, { status: 'live', startedAt: 5000, sampleRate: 16000 })
  assert.deepEqual(microphone.calls, ['start'])

  const refused = new FakeMicrophonePort()
  const refusing = new CaptureService({
    microphone: refused,
    permission: permissionPort('not-determined')
  })
  assert.deepEqual(await refusing.start('session'), {
    status: 'failed',
    code: 'MICROPHONE_BLOCKED'
  })
  assert.deepEqual(refused.calls, [])
})

test('launch warm-up prepares the unit only when permission is already granted', () => {
  const granted = new FakeMicrophonePort()
  new CaptureService({ microphone: granted, permission: permissionPort('granted') }).warmUp()
  assert.deepEqual(granted.calls, ['prepare'])
  const undecided = new FakeMicrophonePort()
  new CaptureService({
    microphone: undecided,
    permission: permissionPort('not-determined')
  }).warmUp()
  assert.deepEqual(undecided.calls, [])
})

test('captured audio becomes one PCM16 WAV at the capture rate only after the device has drained', async () => {
  const microphone = new FakeMicrophonePort({ holdStop: true })
  microphone.sampleRate = 44100
  const service = new CaptureService({ microphone, permission: permissionPort('granted') })
  assert.equal((await service.start('session')).status, 'live')
  microphone.deliver(pcm(100, 7))

  let settled = false
  const stopping = service.stop('session')!
  void stopping.then(() => {
    settled = true
  })
  await flush()
  assert.equal(settled, false, 'audio must not be handed over while the device is still delivering')
  microphone.drain(pcm(50, 9))
  const result = await stopping

  assert.equal(result.audioBytes, 300)
  assert.equal(result.inputLost, false)
  const wav = result.wav
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ')
  assert.equal(wav.readUInt16LE(22), 1)
  assert.equal(wav.readUInt32LE(24), 44100)
  assert.equal(wav.readUInt32LE(28), 44100 * 2)
  assert.equal(wav.readUInt16LE(34), 16)
  assert.equal(wav.readUInt32LE(40), 300)
  assert.equal(wav.length, 344)
  assert.equal(wav.readInt16LE(44), 7)
  assert.equal(wav.readInt16LE(44 + 200), 9)
  assert.equal(service.stop('session'), null, 'the take is handed over exactly once')
  assert.equal(microphone.calls.filter((call) => call === 'stop').length, 1)
})

test('a cancel while the device is opening releases it once it opens and delivers nothing', async () => {
  const microphone = new FakeMicrophonePort({ holdStart: true })
  const service = new CaptureService({ microphone, permission: permissionPort('granted') })
  const starting = service.start('session')
  await flush()
  await service.cancel('session')
  assert.deepEqual(microphone.calls, ['start'])
  microphone.finishStart()
  assert.deepEqual(await starting, { status: 'cancelled' })
  assert.deepEqual(microphone.calls, ['start', 'stop'])
  assert.equal(service.stop('session'), null)
  // The device is free again for the next dictation.
  const next = service.start('next')
  await flush()
  microphone.finishStart()
  assert.equal((await next).status, 'live')
})

test('input loss is reported once for the live session and the audio so far is still returned', async () => {
  const microphone = new FakeMicrophonePort()
  const service = new CaptureService({ microphone, permission: permissionPort('granted') })
  const losses: string[] = []
  service.onInputLoss((sessionId) => losses.push(sessionId))
  assert.equal((await service.start('session')).status, 'live')
  microphone.deliver(pcm(10))
  microphone.handlers?.onInputLoss()
  microphone.handlers?.onInputLoss()
  assert.deepEqual(losses, ['session'])
  const result = await service.stop('session')!
  assert.equal(result.inputLost, true)
  assert.equal(result.audioBytes, 20)
  microphone.handlers?.onInputLoss()
  assert.deepEqual(losses, ['session'])
})

test('a take past the byte budget is delivered oversized so the existing too-long error applies', async () => {
  const microphone = new FakeMicrophonePort()
  const service = new CaptureService({
    microphone,
    permission: permissionPort('granted'),
    maxAudioBytes: 1000
  })
  assert.equal((await service.start('session')).status, 'live')
  for (let chunk = 0; chunk < 20; chunk += 1) microphone.deliver(pcm(100))
  const result = await service.stop('session')!
  assert.ok(result.audioBytes > 1000 && result.audioBytes <= 1200, `kept ${result.audioBytes}`)
  const claims = { acceptAudioBlob: () => true }
  assert.equal(
    claimSessionAudioBlob(claims, 'session', result.wav.subarray(0, 44 + 1000)),
    'accepted'
  )
  assert.equal(
    claimSessionAudioBlob({ acceptAudioBlob: () => true }, 'session', result.wav),
    'accepted'
  )
})

test('a device that refuses to start fails the session and frees the service for the next one', async () => {
  const microphone = new FakeMicrophonePort()
  microphone.failStart = true
  const service = new CaptureService({ microphone, permission: permissionPort('granted') })
  assert.deepEqual(await service.start('session'), { status: 'failed', code: 'CAPTURE_FAILED' })
  microphone.failStart = false
  assert.equal((await service.start('next')).status, 'live')
})

test('voice features reach listeners for the live session at frame cadence and stop with it', async () => {
  const microphone = new FakeMicrophonePort()
  let clock = 0
  const service = new CaptureService({
    microphone,
    permission: permissionPort('granted'),
    monotonicNow: () => clock,
    featureIntervalMs: 16
  })
  const updates: string[] = []
  service.onVoiceFeatures((sessionId, features) => {
    updates.push(sessionId)
    assert.ok(Math.abs(features.low + features.mid + features.high - 1) < 0.001)
  })
  assert.equal((await service.start('session')).status, 'live')
  microphone.deliver(pcm(160))
  clock = 5
  microphone.deliver(pcm(160))
  clock = 20
  microphone.deliver(pcm(160))
  assert.deepEqual(updates, ['session', 'session'])
  await service.stop('session')!
  clock = 40
  microphone.deliver(pcm(160))
  assert.deepEqual(updates, ['session', 'session'])
})

test('a device that cannot confirm it stopped fails the take instead of releasing it', async () => {
  const microphone = new FakeMicrophonePort()
  const service = new CaptureService({ microphone, permission: permissionPort('granted') })
  assert.equal((await service.start('session')).status, 'live')
  microphone.deliver(pcm(10))
  microphone.failStop = true
  await assert.rejects(service.stop('session')!, /refused to stop/)
  assert.equal(service.stop('session'), null, 'the failed take is not offered again')
})

test('disposal during a pending start yields no live capture and never stops a released port', async () => {
  const microphone = new FakeMicrophonePort({ holdStart: true })
  const service = new CaptureService({ microphone, permission: permissionPort('granted') })
  const starting = service.start('session')
  await flush()
  service.dispose()
  assert.deepEqual(microphone.calls, ['start', 'dispose'])
  microphone.finishStart()
  assert.deepEqual(await starting, { status: 'cancelled' })
  assert.deepEqual(microphone.calls, ['start', 'dispose'])
  assert.deepEqual(await service.start('next'), { status: 'failed', code: 'CAPTURE_FAILED' })
})

test('a packaged smoke launch never builds the unit even with the microphone already granted', () => {
  const microphone = new FakeMicrophonePort()
  const permission = permissionPort('granted')
  const service = shouldUseMainCapture({ hasPackagedSmokeLaunch: true })
    ? new CaptureService({ microphone, permission })
    : undefined
  service?.warmUp()
  assert.deepEqual(microphone.calls, [])
  assert.equal(shouldUseMainCapture({ hasPackagedSmokeLaunch: false }), true)
})
