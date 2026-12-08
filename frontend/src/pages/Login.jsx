import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { homeRouteFor, useAuth } from '../context/AuthContext.jsx';

export default function Login() {
  const navigate = useNavigate();
  const { loginSession } = useAuth();
  const [mode, setMode] = useState('login');
  const [role, setRole] = useState('participant');
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    phone: '',
    home_college: '',
    college_name: '',
    college_city: '',
    college_state: '',
    college_website: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const isSignup = mode === 'signup';
  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const payload = isSignup
        ? {
            role,
            name: form.name,
            email: form.email,
            password: form.password,
            phone: form.phone,
            home_college: form.home_college,
            college:
              role === 'organizer'
                ? {
                    name: form.college_name,
                    city: form.college_city,
                    state: form.college_state,
                    website: form.college_website,
                  }
                : undefined,
          }
        : { email: form.email, password: form.password };

      const data = await api(isSignup ? '/auth/signup' : '/auth/login', {
        method: 'POST',
        body: payload,
      });
      loginSession(data);
      navigate(homeRouteFor(data.user), { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-container mx-auto px-6 py-14">
      <div className="max-w-md mx-auto card-surface p-6 flex flex-col gap-5">
        <h1 className="text-section-heading text-ink m-0">
          {isSignup ? 'Create account' : 'Log in'}
        </h1>

        <div role="tablist" aria-label="Authentication mode" className="grid grid-cols-2 gap-2 p-1 rounded bg-surface-container">
          <button
            type="button"
            role="tab"
            aria-selected={!isSignup}
            onClick={() => { setMode('login'); setError(''); }}
            className={!isSignup ? 'btn-secondary' : 'btn-outline'}
          >
            Log in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isSignup}
            onClick={() => { setMode('signup'); setError(''); }}
            className={isSignup ? 'btn-secondary' : 'btn-outline'}
          >
            Sign up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {isSignup && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRole('participant')}
                className={role === 'participant' ? 'btn-secondary' : 'btn-outline'}
              >
                Student
              </button>
              <button
                type="button"
                onClick={() => setRole('organizer')}
                className={role === 'organizer' ? 'btn-secondary' : 'btn-outline'}
              >
                College organizer
              </button>
            </div>
          )}

          {isSignup && (
            <div className="flex flex-col gap-1">
              <label htmlFor="auth-name" className="text-label-md text-ink">
                Full name
              </label>
              <input
                id="auth-name"
                required
                value={form.name}
                onChange={update('name')}
                placeholder="Your name"
                className="input-field"
              />
            </div>
          )}

          <div className="flex flex-col gap-1">
            <label htmlFor="auth-email" className="text-label-md text-ink">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={form.email}
              onChange={update('email')}
              placeholder="Email address"
              className="input-field"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="auth-password" className="text-label-md text-ink">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              value={form.password}
              onChange={update('password')}
              placeholder="Minimum 6 characters"
              className="input-field"
            />
          </div>

          {isSignup && (
            <div className="flex flex-col gap-1">
              <label htmlFor="auth-phone" className="text-label-md text-ink">
                Phone
              </label>
              <input
                id="auth-phone"
                value={form.phone}
                onChange={update('phone')}
                placeholder="Phone number"
                className="input-field"
              />
            </div>
          )}

          {isSignup && role === 'participant' && (
            <div className="flex flex-col gap-1">
              <label htmlFor="auth-home-college" className="text-label-md text-ink">
                College Name
              </label>
              <input
                id="auth-home-college"
                value={form.home_college}
                onChange={update('home_college')}
                placeholder="College Name"
                className="input-field"
              />
            </div>
          )}

          {isSignup && role === 'organizer' && (
            <fieldset className="border border-outline-variant rounded-md p-4 flex flex-col gap-3">
              <legend className="text-label-md text-ink px-1">College details</legend>
              <div className="flex flex-col gap-1">
                <label htmlFor="org-college-name" className="text-label-md text-ink">
                  College Name
                </label>
                <input
                  id="org-college-name"
                  required
                  value={form.college_name}
                  onChange={update('college_name')}
                  placeholder="College Name"
                  className="input-field"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor="org-college-city" className="text-label-md text-ink">
                    City
                  </label>
                  <input
                    id="org-college-city"
                    required
                    value={form.college_city}
                    onChange={update('college_city')}
                    placeholder="City"
                    className="input-field"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor="org-college-state" className="text-label-md text-ink">
                    State
                  </label>
                  <input
                    id="org-college-state"
                    value={form.college_state}
                    onChange={update('college_state')}
                    placeholder="State"
                    className="input-field"
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="org-college-website" className="text-label-md text-ink">
                  Website
                </label>
                <input
                  id="org-college-website"
                  value={form.college_website}
                  onChange={update('college_website')}
                  placeholder="https://"
                  className="input-field"
                />
              </div>
            </fieldset>
          )}

          {error && (
            <p role="alert" className="text-label-md text-error m-0">
              {error}
            </p>
          )}

          <button type="submit" disabled={busy} className="btn-primary w-full">
            {busy ? 'Please wait…' : isSignup ? 'Create account' : 'Log in'}
          </button>
        </form>
      </div>
    </div>
  );
}
