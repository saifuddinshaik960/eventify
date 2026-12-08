import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { Layout } from './components/Layout.jsx';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import Landing from './pages/Landing.jsx';
import Login from './pages/Login.jsx';
import Explore from './pages/Explore.jsx';
import EventDetail from './pages/EventDetail.jsx';
import Verify from './pages/Verify.jsx';
import AdmitCardTicket from './pages/AdmitCardTicket.jsx';
import MyTickets from './pages/MyTickets.jsx';
import OrganizerDashboard from './pages/OrganizerDashboard.jsx';
import CreateEvent from './pages/CreateEvent.jsx';
import ReviewStudents from './pages/ReviewStudents.jsx';
import GateCheckin from './pages/GateCheckin.jsx';

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Layout>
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
        </Layout>
      </AuthProvider>
    </BrowserRouter>
  );
}
