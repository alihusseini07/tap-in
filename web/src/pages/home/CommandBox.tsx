import { useRef, useState } from 'react'
import { quietButton } from './styles.ts'

/**
 * A command to type or paste, with Copy (#59; shared with #98's install
 * step). If the clipboard can't be used, it says so and selects the command
 * for the keyboard instead.
 */
export default function CommandBox({ command, label = 'Copy' }: { command: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const commandText = useRef<HTMLElement>(null)

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 rounded-control bg-fill py-1 pr-1 pl-3">
        <code
          ref={commandText}
          translate="no"
          className="min-w-0 flex-1 font-mono text-base break-words select-all"
        >
          {command}
        </code>
        <button
          type="button"
          className={quietButton}
          onClick={() => {
            const fail = () => {
              setCopyFailed(true)
              const text = commandText.current
              if (text) window.getSelection()?.selectAllChildren(text)
            }
            if (!navigator.clipboard) return fail()
            navigator.clipboard.writeText(command).then(() => {
              setCopied(true)
              setCopyFailed(false)
            }, fail)
          }}
        >
          {copied ? 'Copied' : label}
        </button>
        <span role="status" className="sr-only">
          {copied ? 'Copied the command.' : ''}
        </span>
      </div>
      {copyFailed && (
        <p role="alert" className="text-sm font-medium text-danger-text">
          Couldn't copy it here. The command is selected: copy it with your keyboard.
        </p>
      )}
    </div>
  )
}
