/** The note box, shown but off until steering lands (#14). */
export default function NoteBar() {
  return (
    <div className="shrink-0 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 lg:px-10">
      <div>
        <div className="flex items-end gap-2 rounded-card border border-border bg-surface p-2 pl-4">
          <textarea
            disabled
            rows={1}
            aria-label="Note to Claude"
            placeholder="Send Claude a note…"
            className="min-h-10 flex-1 resize-none bg-transparent py-2 text-base outline-none placeholder:text-subtle disabled:cursor-not-allowed"
          />
          <button
            type="button"
            disabled
            aria-label="Send note"
            className="flex size-10 shrink-0 items-center justify-center rounded-control bg-fill-strong text-subtle disabled:cursor-not-allowed"
          >
            <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 19V5M6 11l6-6 6 6" />
            </svg>
          </button>
        </div>
        <p className="mt-1.5 text-center text-xs text-subtle">Notes to Claude are coming soon. They reach Claude after its current step.</p>
      </div>
    </div>
  )
}
