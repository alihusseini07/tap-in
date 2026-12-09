import type { SupabaseClient } from '@supabase/supabase-js'
import { useState } from 'react'
import { Navigate, useParams } from 'react-router'
import { parseBrief, parseOptions } from '../lib/brief.ts'
import type { Database } from '../lib/database.types.ts'
import { useLiveSession } from '../lib/useLiveSession.ts'
import { ConnectionMessage, NAME_KEY, WithSupabase } from './connection.tsx'
import Layout from './Layout.tsx'

// The decision brief (#9): opened from a decision's /d/ link.
export default function BriefPage() {
  const { token = '' } = useParams()
  return <WithSupabase title="Decision brief">{(client) => <DecisionBrief client={client} token={token} />}</WithSupabase>
}

function DecisionBrief({ client, token }: { client: SupabaseClient<Database>; token: string }) {
  // No name form: reading should cost no taps (Ali, Dec 9). Join under the
  // name this browser remembers from the live page, or blank, which
  // join_session keeps as the earlier name or makes "Guest". #10 asks for a
  // name when the teammate answers.
  const [name] = useState(() => localStorage.getItem(NAME_KEY) ?? '')
  const state = useLiveSession(client, token, name)
  const joined = state.status === 'live' || state.status === 'stopped'

  // A session link opened at /d/: it has no decision, so show the live session.
  if (joined && state.decisionId === null) return <Navigate to={`/s/${token}`} replace />

  const decision = state.decisionId ? state.timeline.decisions.get(state.decisionId) : undefined
  if (!decision) {
    return (
      <Layout title="Decision brief">
        <ConnectionMessage state={state} />
        {joined && <p>This decision isn't available.</p>}
      </Layout>
    )
  }

  const brief = parseBrief(decision.brief)
  const options = parseOptions(decision.options)
  return (
    <Layout title="Decision brief">
      {state.status === 'stopped' && <p className="font-semibold">The host stopped sharing.</p>}
      <p>{decision.question}</p>
      <p>
        For: {decision.assignee ?? '-'} ({decision.role ?? '-'}) · Status: {decision.status}
        {decision.answer && ` · Answer: ${decision.answer} by ${decision.answered_by ?? 'a teammate'}`}
      </p>
      <ul>
        {options.map((option) => (
          <li key={option.label}>
            {option.label}: {option.tradeoff ?? '-'}
          </li>
        ))}
      </ul>
      <p>
        Recommends: {decision.recommendation ?? '-'} ({decision.recommendation_reason ?? '-'})
      </p>
      <pre className="text-xs whitespace-pre-wrap">{JSON.stringify(brief, null, 2)}</pre>
    </Layout>
  )
}
