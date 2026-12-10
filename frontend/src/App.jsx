import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { Layout } from './components/Layout.jsx';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import { LoadingState } from './components/StatePanels.jsx';
import Landing from './pages/Landing.jsx';
import Login from './pages/Login.jsx';
import Explore from './pages/Explore.jsx';
import EventDetail from './pages/EventDetail.jsx';
import Verify from './pages/Verify.jsx';
import MyTickets from './pages/MyTickets.jsx';

const AdmitCardTicket = lazy(() => import('./pages/AdmitCardTicket.jsx'));
const OrganizerDashboard = lazy(() => import('./pages/OrganizerDashboard.jsx'));
const CreateEvent = lazy(() => import('./pages/CreateEvent.jsx'));
const ReviewStudents = lazy(() => import('./pages/ReviewStudents.jsx'));
const GateCheckin = lazy(() => import('./pages/GateCheckin.jsx'));

function PageFallback() {
  return (
    <div className="max-w-container mx-auto px-4 sm:px-6 py-10 sm:py-14">
      <LoadingState label="Loading page…" />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Layout>
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/login" element={<Login />} />
              <Route
                path="/explore"
                element={
                  <ProtectedRoute role="participant">
                    <Explore />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/events/:id"
                element={
                  <ProtectedRoute role="participant">
                    <EventDetail />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/events/:id/verify"
                element={
                  <ProtectedRoute role="participant">
                    <Verify />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/tickets/:id"
                element={
                  <ProtectedRoute role="participant">
                    <AdmitCardTicket />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/tickets"
                element={
                  <ProtectedRoute role="participant">
                    <MyTickets />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/organizer"
                element={
                  <ProtectedRoute role="organizer">
                    <OrganizerDashboard />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/organizer/events/new"
                element={
                  <ProtectedRoute role="organizer">
                    <CreateEvent />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/organizer/events/:id/students"
                element={
                  <ProtectedRoute role="organizer">
                    <ReviewStudents />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/organizer/checkin"
                element={
                  <ProtectedRoute role="organizer">
                    <GateCheckin />
                  </ProtectedRoute>
                }
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </Layout>
      </AuthProvider>
    </BrowserRouter>
  );
}
