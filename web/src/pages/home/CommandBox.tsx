import { useRef, useState } from 'react'
import { quietButton } from '../ui/styles.ts'

/**
 * A command to type or paste, with Copy (#59; shared with #98's install
 * step). If the clipboard can't be used, it says so and selects the command
 * for the keyboard instead.
 */
export default function CommandBox({
  command,
  label = 'Copy',
  copiedMessage = 'Copied the command.',
  copyName,
}: {
  command: string
  label?: string
  /** The button's name for screen readers, where several sit on one page (#60: "Copy /tap-in:collaborate"). */
  copyName?: string
  /** What's announced once it's copied (#84: a team's invite link). */
  copiedMessage?: string
}) {
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const commandText = useRef<HTMLElement>(null)

  return (
    <div className="space-y-2">
      {/* On phones Copy goes under the command, so it isn't squeezed into a narrow column (clean-ui review). */}
      <div className="flex flex-col gap-1 rounded-control bg-fill py-1 pr-1 pl-3 sm:flex-row sm:items-center sm:gap-2">
        <code
          ref={commandText}
          translate="no"
          className="min-w-0 flex-1 pt-2 font-mono text-base break-words select-all sm:pt-0"
        >
          {command}
        </code>
        <button
          type="button"
          aria-label={copyName}
          className={`${quietButton} self-end sm:self-auto`}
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
          {copied ? copiedMessage : ''}
        </span>
      </div>
      {copyFailed && (
        <p role="alert" className="text-sm font-medium text-danger-text">
          Couldn't copy it here. It's selected: copy it with your keyboard.
        </p>
      )}
    </div>
  )
}
