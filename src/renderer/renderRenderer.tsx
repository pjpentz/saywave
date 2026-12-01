import React from 'react'
import ReactDOM from 'react-dom/client'

import { ThemedRenderer } from './ThemedRenderer'

import './index.css'

export const renderRenderer = (View: React.ComponentType): void => {
  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode>
      <ThemedRenderer>
        <View />
      </ThemedRenderer>
    </React.StrictMode>
  )
}
