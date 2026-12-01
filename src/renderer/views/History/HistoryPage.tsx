import { FC } from 'react'
import { useHistoryContext } from '../../hooks/useHistoryContext'
import { CopyButton } from '@renderer/components/functional/CopyButton'
import { useCopy } from '@renderer/hooks/useCopy'
import HistoryNav from './HistoryNav'
import { Trash2 } from 'lucide-react'
import IconButton from '@renderer/components/ui/IconButton'
import { SaywaveEditor } from '@renderer/components/functional/editor/SaywaveEditor'

/**
 * History page component
 * Handles transcription history list and content display
 */
const HistoryPage: FC = () => {
  const {
    historyItems,
    selectedItem,
    selectHistoryItem,
    isInitialLoading,
    error,
    deleteHistoryItem
  } = useHistoryContext()
  const { isCopying, copySuccess, handleCopy } = useCopy()

  if (isInitialLoading) {
    return (
      <div className="flex flex-1 items-center justify-center" role="status">
        <p className="text-bodyR text-text-icon-3">Loading history...</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <div className="text-center">
          <p className="mb-2 text-bodyR font-medium text-status-error">History is unavailable</p>
          <p className="text-bodyS text-text-icon-3">{error}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full w-full justify-center items-start">
      <div className="bg-container-1 border border-border-2 rounded-lg flex w-full max-w-[calc(100vw-16px)] h-[calc(100vh-16px)] overflow-y-auto mt-2 mr-2 mb-2 ml-0">
        {/* Side Navigation */}
        <HistoryNav
          selectedItemId={selectedItem?.id}
          onSelect={(id) => {
            if (historyItems.some((item) => item.id === id)) {
              void selectHistoryItem(id)
            }
          }}
        />
        {/* Main Content Area */}
        <div className="flex-1 overflow-y-auto">
          {/* Content Header */}
          <div className="relative h-10 flex items-center border-b border-border-1 draggable px-2 sticky top-0 z-10 rounded-t-lg">
            {/* Trash button on the left */}
            {selectedItem && (
              <div className="no-drag mr-2">
                <IconButton
                  aria-label="Delete history entry"
                  tooltip="Delete entry"
                  tooltipPosition="right"
                  onClick={async () => {
                    if (
                      window.confirm(
                        'Are you sure you want to delete this entry? This action cannot be undone.'
                      )
                    ) {
                      await deleteHistoryItem(selectedItem.id)
                    }
                  }}
                >
                  <Trash2 className="w-4 h-4" />
                </IconButton>
              </div>
            )}
            <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-h1 font-medium text-text-icon-3 whitespace-nowrap pointer-events-none">
              {selectedItem ? new Date(selectedItem.timestamp).toLocaleString() : ''}
            </span>
            {selectedItem && (
              <div className="ml-auto flex items-center gap-2 no-drag">
                <CopyButton
                  onCopy={() => handleCopy(selectedItem.formattedText || selectedItem.text)}
                  isCopying={isCopying}
                  copySuccess={copySuccess}
                />
              </div>
            )}
          </div>
          {/* Content Body */}
          <div>
            <div className="text-text-icon-3">
              {selectedItem ? (
                selectedItem.editorState ? (
                  <div className="px-6 py-5">
                    <SaywaveEditor
                      key={`${selectedItem.id}-${selectedItem.lastEditedAt ?? 0}`}
                      initialContent={selectedItem.editorState}
                      editable={false}
                      fillHeight={false}
                      markdownLivePreviewEnabled={false}
                      className="border-0 bg-transparent text-text-icon-5"
                    />
                  </div>
                ) : (
                  <div className="px-6 py-5">
                    <p className="mx-auto max-w-3xl whitespace-pre-wrap px-3 py-2 text-bodyR text-text-icon-5">
                      {selectedItem.text}
                    </p>
                  </div>
                )
              ) : (
                <div className="text-center text-text-icon-3 mt-8">
                  <p>{historyItems.length === 0 ? 'No entries yet' : 'Select an entry'}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export default HistoryPage
