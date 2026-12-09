/**
 * The host's own words on a brief (#11): what they typed after /ask-teammate,
 * redacted and cut to 280 characters on their laptop. One plain line, kept
 * apart from Claude's text and marked as theirs. Rendered as React text,
 * never HTML. Shown at the top of the decision panel's digest (Digest.tsx,
 * #50), in the theme's tokens.
 */
export default function HostNote({ note, hostName }: { note: string; hostName: string | null }) {
  return (
    <p className="border-l-2 border-border-strong pl-3 break-words text-foreground">
      <span className="font-medium">From {hostName ?? 'the host'}:</span> {note}
    </p>
  )
}
