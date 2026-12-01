import type { TranscriptionModel, TranscriptionOptions } from './providers/ITranscriptionProvider'

/** Narrow main-process workflow surface used by recording IPC and model availability IPC. */
export interface TranscriptionWorkflowService {
  transcribeAndRewrite(
    audioFilePath: string,
    bundleId: string | undefined,
    // Required at the production workflow boundary so new session callers cannot
    // silently omit cancellation even though concrete test services may ignore it.
    options: TranscriptionOptions
  ): Promise<string>
  getAvailableModels(): Promise<TranscriptionModel[]>
  hasAvailableSelectedModel(): Promise<boolean>
}
