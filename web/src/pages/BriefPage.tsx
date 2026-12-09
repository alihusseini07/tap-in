import type { SupabaseClient } from '@supabase/supabase-js'
import { useState } from 'react'
import { Navigate, useParams } from 'react-router'
import type { Database } from '../lib/database.types.ts'
import { sendAnswer } from '../lib/answer.ts'
import { useLiveSession } from '../lib/useLiveSession.ts'
import { ConnectionMessage, NAME_KEY, WithSupabase } from './connection.tsx'
import { forWhom } from '../lib/brief.ts'
import type { Answering } from './brief/AnswerForm.tsx'
import Digest from './brief/Digest.tsx'
import Layout from './Layout.tsx'
import { Summary } from './session/parts.tsx'

// The decision brief (#9): opened from a decision's /d/ link.
export default function BriefPage() {
  const { token = '' } = useParams()
  return <WithSupabase title="Decision brief">{(client) => <DecisionBrief client={client} token={token} />}</WithSupabase>
}

function DecisionBrief({ client, token }: { client: SupabaseClient<Database>; token: string }) {
  // No name form: reading should cost no taps (Ali, Dec 9). Join under the
  // name this browser remembers from the live page, or blank, which
  // join_session keeps as the earlier name or makes "Guest". Answering (#10)
  // asks for a name then, if the browser has none.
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
        {state.status === 'stopped' && <p className="font-semibold">The host stopped sharing.</p>}
        {state.status === 'live' && <p>This decision isn't available.</p>}
      </Layout>
    )
  }

  // #10: answer under the remembered name, or ask for one at answer time.
  const answering: Answering = {
    needsName: !name.trim(),
    send: async (answer, note, given) => {
      const result = await sendAnswer(client, { token, decisionId: decision.id, name: given, answer, note })
      if (result.ok && given !== null) localStorage.setItem(NAME_KEY, given.trim())
      return result
    },
  }

  return (
    <Layout title={<Summary text={decision.question} />} kicker={`For ${forWhom(decision)}`}>
      <Digest
        decision={decision}
        session={state.session}
        stopped={state.status === 'stopped'}
        liveHref={`/s/${token}`}
        answering={answering}
      />
    </Layout>
  )
}
