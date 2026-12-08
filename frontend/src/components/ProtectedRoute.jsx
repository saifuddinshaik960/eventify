import { Navigate } from 'react-router-dom';
import { homeRouteFor, useAuth } from '../context/AuthContext.jsx';
import { LoadingState } from './StatePanels.jsx';

export function ProtectedRoute({ role, children }) {
  const { user, ready } = useAuth();

  if (!ready) {
    return (
      <div className="max-w-container mx-auto px-6 py-14">
        <LoadingState label="Checking your session…" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (role && user.role !== role) {
    return <Navigate to={homeRouteFor(user)} replace />;
  }

  return children;
}
