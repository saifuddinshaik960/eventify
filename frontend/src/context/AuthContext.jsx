import { createContext, useContext, useEffect, useState } from 'react';
import { api, getToken, setToken } from '../lib/api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setReady(true);
      return;
    }

    let active = true;
    api('/me')
      .then((data) => {
        if (active) setUser(data.user || null);
      })
      .catch(() => {
        setToken('');
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setReady(true);
      });

    return () => {
      active = false;
    };
  }, []);

  const loginSession = ({ token, user: nextUser }) => {
    setToken(token);
    setUser(nextUser);
  };

  const logout = () => {
    setToken('');
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, ready, loginSession, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

export function homeRouteFor(user) {
  if (!user) return '/login';
  return user.role === 'organizer' ? '/organizer' : '/explore';
}
