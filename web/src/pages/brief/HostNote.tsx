/**
 * The host's own words on a brief (#11): what they typed after /ask-teammate,
 * redacted and cut to 280 characters on their laptop. One plain line, kept
 * apart from Claude's text and marked as theirs. Rendered as React text,
 * never HTML. Its own file so #50's brief page (Digest.tsx) can use it too.
 */
export default function HostNote({ note, hostName }: { note: string; hostName: string | null }) {
  return (
    <p className="border-l-2 border-slate-300 pl-3 text-slate-700">
      <span className="font-medium">From {hostName ?? 'the host'}:</span> {note}
    </p>
  )
}
