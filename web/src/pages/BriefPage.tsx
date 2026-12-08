import { useParams } from 'react-router'
import Layout from './Layout.tsx'

// Placeholder: the decision brief comes in #9.
export default function BriefPage() {
  const { token } = useParams()
  return (
    <Layout title="Decision brief">
      <p>This page will show a decision for you to answer.</p>
      <p className="text-sm text-slate-500">Link: {token}</p>
    </Layout>
  )
}
