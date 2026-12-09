import { Route, Routes } from 'react-router'
import HomePage from './pages/HomePage.tsx'
import NotFoundPage from './pages/NotFoundPage.tsx'
import SessionPage from './pages/SessionPage.tsx'

// Page URLs (#2):
//   /s/<token>  live session, opened from the /collaborate link (#13)
//   /d/<token>  a decision's link (#9): the live session with the decision
//               panel open on it (#50)
export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/s/:token" element={<SessionPage />} />
      <Route path="/d/:token" element={<SessionPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
