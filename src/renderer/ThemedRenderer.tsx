import React from 'react'

import { useTheme } from './hooks/useTheme'

export const ThemedRenderer = ({ children }: { children: React.ReactNode }): React.JSX.Element => {
  useTheme()
  return <>{children}</>
}
