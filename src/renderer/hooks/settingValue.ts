/** Settings reads may contain a response envelope; callers validate the value they need. */
export const unwrapSettingValue = (result: unknown): unknown =>
  result && typeof result === 'object' && 'data' in result ? result.data : result
