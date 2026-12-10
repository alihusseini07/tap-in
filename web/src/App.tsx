import { Route, Routes } from 'react-router'
import ConnectPage from './pages/ConnectPage.tsx'
import HomePage from './pages/HomePage.tsx'
import NotFoundPage from './pages/NotFoundPage.tsx'
import SessionPage from './pages/SessionPage.tsx'

// Page URLs (#2):
//   /s/<token>  live session, opened from the /collaborate link (#13)
//   /d/<token>  a decision's link (#9): the live session with the decision
//               panel open on it (#50)
//   /connect/<token>  /tap-in:connect's link: approve linking Claude Code to
//               your account (#59)
export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      {/* Keyed apart, so moving from /d/ to /s/ (a session link opened at /d/)
          starts the page fresh: /d/ joins with no name form, /s/ asks for one. */}
      <Route path="/s/:token" element={<SessionPage key="s" />} />
      <Route path="/d/:token" element={<SessionPage key="d" />} />
      <Route path="/connect/:token" element={<ConnectPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
