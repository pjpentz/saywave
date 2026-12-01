const WAV_HEADER_BYTES = 44
const CHANNELS = 1
const BYTES_PER_SAMPLE = 2

/** One canonical PCM16 mono WAV with exact sizes, ready for the session pipeline. */
export const createPcm16MonoWav = (chunks: readonly Buffer[], sampleRate: number): Buffer => {
  const dataBytes = chunks.reduce((total, chunk) => total + chunk.length, 0)
  const wav = Buffer.alloc(WAV_HEADER_BYTES + dataBytes)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(CHANNELS, 22)
  wav.writeUInt32LE(sampleRate, 24)
  wav.writeUInt32LE(sampleRate * CHANNELS * BYTES_PER_SAMPLE, 28)
  wav.writeUInt16LE(CHANNELS * BYTES_PER_SAMPLE, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(dataBytes, 40)
  let offset = WAV_HEADER_BYTES
  for (const chunk of chunks) {
    chunk.copy(wav, offset)
    offset += chunk.length
  }
  return wav
}
