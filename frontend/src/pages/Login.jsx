import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import {
  validateEmail,
  validateHumanText,
  validatePhone,
  validateStrongPassword,
} from '../lib/validation.js';
import { homeRouteFor, useAuth } from '../context/AuthContext.jsx';

export default function Login() {
  const navigate = useNavigate();
  const { loginSession } = useAuth();
  const [mode, setMode] = useState('login');
  const [role, setRole] = useState('participant');
  const [resetStep, setResetStep] = useState(null); // null | 'request' | 'confirm'
  const [resetEmail, setResetEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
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
  const isResetting = resetStep !== null;
  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const openResetFlow = () => {
    setError('');
    setStatusMessage('');
    setResetEmail(form.email.trim());
    setResetCode('');
    setNewPassword('');
    setResetStep('request');
  };

  const closeResetFlow = () => {
    setError('');
    setResetStep(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    const emailCheck = validateEmail(form.email);
    if (!emailCheck.valid) {
      setError(emailCheck.error);
      return;
    }

    let payload;
    if (isSignup) {
      const nameCheck = validateHumanText(form.name, 'Full name');
      if (!nameCheck.valid) {
        setError(nameCheck.error);
        return;
      }
      const passwordCheck = validateStrongPassword(form.password);
      if (!passwordCheck.valid) {
        setError(passwordCheck.error);
        return;
      }
      const phoneCheck = validatePhone(form.phone);
      if (!phoneCheck.valid) {
        setError(phoneCheck.error);
        return;
      }

      let collegePayload;
      let cleanHomeCollege = '';
      if (role === 'organizer') {
        const orgCollegeCheck = validateHumanText(form.college_name, 'College name');
        if (!orgCollegeCheck.valid) {
          setError(orgCollegeCheck.error);
          return;
        }
        const city = form.college_city.trim().replace(/\s+/g, ' ');
        if (!city) {
          setError('College city is required');
          return;
        }
        collegePayload = {
          name: orgCollegeCheck.value,
          city,
          state: form.college_state.trim().replace(/\s+/g, ' '),
          website: form.college_website.trim(),
        };
      } else if (form.home_college.trim()) {
        const homeCollegeCheck = validateHumanText(form.home_college, 'College name');
        if (!homeCollegeCheck.valid) {
          setError(homeCollegeCheck.error);
          return;
        }
        cleanHomeCollege = homeCollegeCheck.value;
      }

      payload = {
        role,
        name: nameCheck.value,
        email: emailCheck.email,
        password: passwordCheck.password,
        phone: phoneCheck.phone,
        home_college: cleanHomeCollege,
        college: collegePayload,
      };
    } else {
      payload = { email: emailCheck.email, password: form.password };
    }

    setBusy(true);
    try {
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

  const handleRequestReset = async (e) => {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    const emailCheck = validateEmail(resetEmail);
    if (!emailCheck.valid) {
      setError(emailCheck.error);
      return;
    }

    setBusy(true);
    try {
      const data = await api('/auth/forgot-password', {
        method: 'POST',
        body: { email: emailCheck.email },
      });
      setResetEmail(emailCheck.email);
      setStatusMessage(
        data.message || 'If an account with that email exists, a reset code has been sent.'
      );
      setResetStep('confirm');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReset = async (e) => {
    e.preventDefault();
    setError('');

    const emailCheck = validateEmail(resetEmail);
    if (!emailCheck.valid) {
      setError(emailCheck.error);
      return;
    }
    const trimmedCode = resetCode.trim();
    if (!trimmedCode) {
      setError('Enter the reset code from your email');
      return;
    }
    const passwordCheck = validateStrongPassword(newPassword);
    if (!passwordCheck.valid) {
      setError(passwordCheck.error);
      return;
    }

    setBusy(true);
    try {
      const data = await api('/auth/reset-password', {
        method: 'POST',
        body: {
          email: emailCheck.email,
          code_or_token: trimmedCode,
          newPassword: passwordCheck.password,
        },
      });
      setResetStep(null);
      setMode('login');
      setForm((f) => ({ ...f, email: emailCheck.email, password: '' }));
      setResetCode('');
      setNewPassword('');
      setStatusMessage(
        data.message || 'Password updated. You can now log in with your new password.'
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-container mx-auto px-4 sm:px-6 py-12 sm:py-14">
      <div className="max-w-md mx-auto card-surface p-6 flex flex-col gap-5">
        <h1 className="text-section-heading text-ink m-0">
          {isResetting
            ? 'Reset password'
            : isSignup
              ? 'Create account'
              : 'Log in'}
        </h1>

        {!isResetting && (
          <div role="tablist" aria-label="Authentication mode" className="grid grid-cols-2 gap-2 p-1 rounded bg-surface-container">
            <button
              type="button"
              role="tab"
              aria-selected={!isSignup}
              onClick={() => { setMode('login'); setError(''); setStatusMessage(''); }}
              className={!isSignup ? 'btn-secondary' : 'btn-outline'}
            >
              Log in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isSignup}
              onClick={() => { setMode('signup'); setError(''); setStatusMessage(''); }}
              className={isSignup ? 'btn-secondary' : 'btn-outline'}
            >
              Sign up
            </button>
          </div>
        )}

        <div aria-live="polite" role="status">
          {statusMessage && (
            <p className="text-label-md text-ok m-0 rounded-md border border-outline-variant bg-surface-container px-3 py-2">
              {statusMessage}
            </p>
          )}
        </div>

        {isResetting && resetStep === 'request' && (
          <form onSubmit={handleRequestReset} className="flex flex-col gap-4">
            <p className="text-body-light text-sm m-0">
              Step 1 of 2: Enter your account email to receive a 15-minute reset code.
            </p>

            <div className="flex flex-col gap-1">
              <label htmlFor="reset-email" className="text-label-md text-ink">
                Email
              </label>
              <input
                id="reset-email"
                type="email"
                required
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                placeholder="Email address"
                className="input-field"
              />
            </div>

            {error && (
              <p role="alert" className="text-label-md text-error m-0">
                {error}
              </p>
            )}

            <button type="submit" disabled={busy} className="btn-primary w-full">
              {busy ? 'Sending code…' : 'Send reset code'}
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => { setError(''); setResetStep('confirm'); }}
                className="text-label-md text-ink underline bg-transparent border-0 p-0 cursor-pointer"
              >
                Already have a code?
              </button>
              <button
                type="button"
                onClick={closeResetFlow}
                className="text-label-md text-body-light underline bg-transparent border-0 p-0 cursor-pointer"
              >
                Back to log in
              </button>
            </div>
          </form>
        )}

        {isResetting && resetStep === 'confirm' && (
          <form onSubmit={handleConfirmReset} className="flex flex-col gap-4">
            <p className="text-body-light text-sm m-0">
              Step 2 of 2: Enter the reset code from your email and choose a new password.
            </p>

            <div className="flex flex-col gap-1">
              <label htmlFor="reset-confirm-email" className="text-label-md text-ink">
                Email
              </label>
              <input
                id="reset-confirm-email"
                type="email"
                required
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                placeholder="Email address"
                className="input-field"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="reset-code" className="text-label-md text-ink">
                Reset code
              </label>
              <input
                id="reset-code"
                required
                value={resetCode}
                onChange={(e) => setResetCode(e.target.value)}
                placeholder="Enter reset code"
                className="input-field"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="reset-new-password" className="text-label-md text-ink">
                New password
              </label>
              <input
                id="reset-new-password"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="input-field"
              />
            </div>

            {error && (
              <p role="alert" className="text-label-md text-error m-0">
                {error}
              </p>
            )}

            <button type="submit" disabled={busy} className="btn-primary w-full">
              {busy ? 'Updating password…' : 'Reset password'}
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => { setError(''); setStatusMessage(''); setResetStep('request'); }}
                className="text-label-md text-ink underline bg-transparent border-0 p-0 cursor-pointer"
              >
                Request another code
              </button>
              <button
                type="button"
                onClick={closeResetFlow}
                className="text-label-md text-body-light underline bg-transparent border-0 p-0 cursor-pointer"
              >
                Back to log in
              </button>
            </div>
          </form>
        )}

        {!isResetting && (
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
                  placeholder="Your full name"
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
                minLength={isSignup ? 8 : 6}
                value={form.password}
                onChange={update('password')}
                placeholder={isSignup ? 'Minimum 8 characters' : 'Minimum 6 characters'}
                className="input-field"
              />
              {!isSignup && (
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={openResetFlow}
                    className="text-label-md text-ink underline bg-transparent border-0 p-0 cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
              )}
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
                  placeholder="10-digit mobile or +E.164 (optional)"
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
        )}
      </div>
    </div>
  );
}
