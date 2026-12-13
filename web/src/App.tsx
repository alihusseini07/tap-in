import { Route, Routes } from 'react-router'
import { useNotifier } from './lib/useNotifier.ts'
import AccountPage, { AccountRedirect } from './pages/AccountPage.tsx'
import ConnectPage from './pages/ConnectPage.tsx'
import HomePage from './pages/HomePage.tsx'
import HowToUsePage from './pages/HowToUsePage.tsx'
import JoinTeamPage from './pages/JoinTeamPage.tsx'
import NotFoundPage from './pages/NotFoundPage.tsx'
import SessionPage from './pages/SessionPage.tsx'
import SignInPage from './pages/SignInPage.tsx'
import TeamsPage from './pages/TeamsPage.tsx'
import WelcomePage from './pages/WelcomePage.tsx'
import WhatTapInDoesPage from './pages/WhatTapInDoesPage.tsx'

// Page URLs (#2):
//   /           signed out, the homepage (#91); signed in, the dashboard: what
//               needs you, your live sessions and teammates (#60)
//   /s/<token>  live session, opened from the /collaborate link (#13)
//   /d/<token>  a decision's link (#9): the live session with the decision
//               panel open on it (#50)
//   /sign-in    sign in or sign up with an email code, then back to ?next=
//               (#59)
//   /settings   the account's settings: its name, linked Claude Code, what
//               viewers can do (#71), Claude Code's settings (#117), teams,
//               sign out (#59; /account until #117, which redirects here)
//   /connect/<token>  /tap-in:connect's link: approve linking Claude Code to
//               your account (#59)
//   /welcome    setting up Claude Code: agree, install, connect, try it;
//               a new account lands here after signing up (#98)
//   /what-tap-in-does  everything the plugin does and sends, readable signed
//               out; what an account agrees to (#98)
//   /how-to-use every command, its fields, and the live page, readable
//               signed out (#60)
//   /teams      your teams: make one, its invite link, members, leave (#84)
//   /join/<token>  a team's invite link: join it (#84)
export default function App() {
  // Desktop notifications while any Tap In tab is open (#121), on every page.
  useNotifier()
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      {/* Keyed apart, so moving from /d/ to /s/ (a session link opened at /d/)
          starts the page fresh: /d/ joins with no name form, /s/ asks for one. */}
      <Route path="/s/:token" element={<SessionPage key="s" />} />
      <Route path="/d/:token" element={<SessionPage key="d" />} />
      <Route path="/sign-in" element={<SignInPage />} />
      <Route path="/settings" element={<AccountPage />} />
      <Route path="/account" element={<AccountRedirect />} />
      <Route path="/connect/:token" element={<ConnectPage />} />
      <Route path="/welcome" element={<WelcomePage />} />
      <Route path="/what-tap-in-does" element={<WhatTapInDoesPage />} />
      <Route path="/how-to-use" element={<HowToUsePage />} />
      <Route path="/teams" element={<TeamsPage />} />
      <Route path="/join/:token" element={<JoinTeamPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
