import { useParams } from 'react-router'
import Layout from './Layout.tsx'

// Placeholder: the live session timeline comes in #13.
export default function SessionPage() {
  const { token } = useParams()
  return (
    <Layout title="Live session">
      <p>This page will show the session live.</p>
      <p className="text-sm text-slate-500">Link: {token}</p>
    </Layout>
  )
}
