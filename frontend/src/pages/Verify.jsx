import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { APP_NAME } from '../config.js';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import { DECLARATION_POINTS } from '../lib/declaration.js';
import { formatInr } from '../lib/format.js';
import { shrinkImageToJpeg } from '../lib/imageResize.js';
import { TicketCard } from '../components/TicketCard.jsx';
import {
  ErrorState,
  LoadingState,
  StatusBadge,
} from '../components/StatePanels.jsx';

const STEPS = ['Verify ID', 'Organizer check', 'Pay', 'Ticket'];

function loadRazorpayCheckout() {
  return new Promise((resolve, reject) => {
    if (window.Razorpay) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = resolve;
    script.onerror = () =>
      reject(new Error('Could not load Razorpay Checkout. Check your internet connection.'));
    document.body.appendChild(script);
  });
}

export default function Verify() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [event, setEvent] = useState(null);
  const [registration, setRegistration] = useState(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');

  const [editingRejected, setEditingRejected] = useState(false);
  const [checking, setChecking] = useState(false);
  const [paying, setPaying] = useState(false);
  const [actionError, setActionError] = useState('');

  const [form, setForm] = useState({
    student_name: user?.name || '',
    id_card_name: '',
    student_college: user?.home_college || '',
    college_id_number: '',
    college_address: '',
  });
  const [photo, setPhoto] = useState('');
  const [agreed, setAgreed] = useState(false);

  const hydrateFromReg = (reg) => {
    if (!reg) return;
    setForm({
      student_name: reg.student_name || user?.name || '',
      id_card_name: reg.id_card_name || '',
      student_college: reg.student_college || user?.home_college || '',
      college_id_number: reg.college_id_number || '',
      college_address: reg.college_address || '',
    });
  };

  const applyState = (evData, regData, signal) => {
    if (signal?.aborted) return;
    setEvent(evData.event || null);
    const match = (regData.registrations || []).find(
      (r) => String(r.event_id) === String(id)
    );
    setRegistration(match || null);
    if (match) hydrateFromReg(match);
  };

  const fetchState = (signal) =>
    Promise.all([api(`/events/${id}`, { signal }), api('/my/registrations', { signal })]).then(
      ([evData, regData]) => applyState(evData, regData, signal)
    );

  useEffect(() => {
    let active = true;
    const ctrl = new AbortController();
    setLoading(true);
    setPageError('');
    fetchState(ctrl.signal)
      .catch((err) => {
        if (active && err.name !== 'AbortError') setPageError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [id]);

  // Rule: poll every 5 seconds while waiting for organizer verification
  useEffect(() => {
    if (registration?.status === 'confirmed' || registration?.verification !== 'pending') {
      return;
    }
    let active = true;
    const ctrl = new AbortController();
    const timer = setInterval(() => {
      api('/my/registrations', { signal: ctrl.signal })
        .then((regData) => {
          if (!active) return;
          const match = (regData.registrations || []).find(
            (r) => String(r.event_id) === String(id)
          );
          if (match) setRegistration(match);
        })
        .catch(() => {});
    }, 5000);
    return () => {
      active = false;
      ctrl.abort();
      clearInterval(timer);
    };
  }, [id, registration?.status, registration?.verification]);

  const updateField = (key) => (e) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const handlePhotoChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setActionError('');
    try {
      const resized = await shrinkImageToJpeg(file);
      setPhoto(resized);
    } catch (err) {
      setActionError(err.message);
    }
  };

  const handleRegisterSubmit = async (e) => {
    e.preventDefault();
    if (!photo) {
      setActionError('Upload a clear photo of your college ID card.');
      return;
    }
    if (!agreed) {
      setActionError('Please read and agree to the declaration.');
      return;
    }

    setActionError('');
    setChecking(true);
    try {
      const data = await api(`/events/${id}/register`, {
        method: 'POST',
        body: {
          ...form,
          id_card_image: photo,
          accept_declaration: true,
        },
      });
      setRegistration(data.registration);
      setEditingRejected(false);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setChecking(false);
    }
  };

  const handlePay = async () => {
    if (!registration) return;
    setActionError('');
    setPaying(true);
    try {
      const data = await api(`/registrations/${registration.id}/pay`, {
        method: 'POST',
      });
      if (data.free) {
        setRegistration(data.registration);
        setPaying(false);
        return;
      }

      await loadRazorpayCheckout();
      const rzp = new window.Razorpay({
        key: data.key_id,
        amount: data.amount,
        currency: data.currency,
        order_id: data.order_id,
        name: APP_NAME,
        description: data.event_name,
        prefill: {
          name: user?.name || '',
          email: user?.email || '',
          contact: user?.phone || '',
        },
        theme: { color: '#FFD84D' },
        handler: async (response) => {
          try {
            const verified = await api('/payments/verify', {
              method: 'POST',
              body: {
                registration_id: data.registration_id,
                ...response,
              },
            });
            setRegistration(verified.registration);
          } catch (err) {
            setActionError(
              `${err.message} If money was deducted, contact the organizer with payment ID ${response.razorpay_payment_id}.`
            );
          } finally {
            setPaying(false);
          }
        },
        modal: {
          ondismiss: () => setPaying(false),
        },
      });

      rzp.on('payment.failed', (resp) => {
        setActionError(resp?.error?.description || 'Payment failed. You can try again.');
        setPaying(false);
      });
      rzp.open();
    } catch (err) {
      setActionError(err.message);
      setPaying(false);
    }
  };

  // Determine which of the 5 Verify states (plus confirmed ticket) is active
  let viewState = 'form';
  if (checking) viewState = 'checking';
  else if (registration?.status === 'confirmed') viewState = 'confirmed';
  else if (registration?.verification === 'approved') viewState = 'approved';
  else if (registration?.verification === 'pending') viewState = 'waiting';
  else if (registration?.verification === 'rejected' && !editingRejected) {
    viewState = 'rejected';
  }

  const activeStepIndex =
    viewState === 'confirmed'
      ? 3
      : viewState === 'approved'
        ? 2
        : viewState === 'waiting' || viewState === 'rejected'
          ? 1
          : 0;

  return (
    <div className="max-w-container mx-auto px-6 py-14 flex flex-col gap-6">
      <Link to={`/events/${id}`} className="text-label-md text-ink underline">
        Back to event
      </Link>

      <div className="flex flex-col gap-1">
        <h1 className="text-section-heading text-ink m-0">
          {event?.name || 'Student verification'}
        </h1>
        {event && (
          <p className="text-caption text-body-light m-0">
            {event.college_name}, {event.college_city} · {formatInr(event.price)}
          </p>
        )}
      </div>

      <ol
        aria-label="Verification steps"
        className="grid grid-cols-2 sm:grid-cols-4 gap-3 list-none p-0 m-0"
      >
        {STEPS.map((step, idx) => (
          <li key={step} className="card-surface p-4 flex items-center gap-2">
            <StatusBadge
              label={String(idx + 1)}
              tone={
                idx < activeStepIndex
                  ? 'ok'
                  : idx === activeStepIndex
                    ? 'dark'
                    : 'neutral'
              }
            />
            <span className="text-label-md text-ink">{step}</span>
          </li>
        ))}
      </ol>

      {loading && <LoadingState label="Loading verification details…" />}
      {!loading && pageError && (
        <ErrorState
          message={pageError}
          onRetry={() => {
            setLoading(true);
            fetchState()
              .catch((err) => setPageError(err.message))
              .finally(() => setLoading(false));
          }}
        />
      )}

      {!loading && !pageError && viewState === 'checking' && (
        <div role="status" aria-live="polite" className="card-surface p-6 flex flex-col gap-3">
          <StatusBadge label="Checking ID" tone="dark" />
          <h2 className="text-card-title text-ink m-0">Checking your ID</h2>
          <p className="text-body-lg text-body-light m-0">
            Comparing your student details with your college ID photo.
          </p>
        </div>
      )}

      {!loading && !pageError && viewState === 'waiting' && (
        <div role="status" aria-live="polite" className="card-surface p-6 flex flex-col gap-3">
          <StatusBadge label="Pending organizer check" tone="neutral" />
          <h2 className="text-card-title text-ink m-0">Waiting for verification</h2>
          <p className="text-body-lg text-body-light m-0">
            The organizer will take a quick look. This page updates by itself.
          </p>
        </div>
      )}

      {!loading && !pageError && viewState === 'approved' && (
        <div role="status" aria-live="polite" className="card-surface p-6 flex flex-col gap-4 items-start">
          <StatusBadge label="Verified" tone="ok" />
          <p className="text-body-lg text-ink m-0">
            You’re verified. Carry your original college ID to the event.
          </p>
          {actionError && (
            <p role="alert" className="text-label-md text-error m-0">
              {actionError}
            </p>
          )}
          <button
            type="button"
            disabled={paying}
            onClick={handlePay}
            className="btn-primary"
          >
            {paying
              ? 'Processing…'
              : event?.price === 0
                ? 'Confirm my free spot'
                : `Pay ${formatInr(event?.price || 0)}`}
          </button>
        </div>
      )}

      {!loading && !pageError && viewState === 'rejected' && (
        <div role="alert" aria-live="polite" className="card-surface p-6 border-error flex flex-col gap-4 items-start">
          <StatusBadge label="Needs correction" tone="error" />
          <h2 className="text-card-title text-ink m-0">Verification rejected</h2>
          <p className="text-body-lg text-error m-0">
            Reason: {registration?.reject_reason}
          </p>
          <button
            type="button"
            onClick={() => setEditingRejected(true)}
            className="btn-primary"
          >
            Edit and resubmit
          </button>
        </div>
      )}

      {!loading && !pageError && viewState === 'confirmed' && registration && (
        <div role="status" aria-live="polite" className="flex flex-col gap-4">
          <p className="rounded-md bg-success-tint text-on-success-tint px-4 py-3 text-body-lg font-semibold m-0">
            You’re registered. Your QR ticket is ready below.
          </p>
          <TicketCard ticket={registration} />
          <div>
            <button
              type="button"
              onClick={() => navigate(`/tickets/${registration.id}`)}
              className="btn-primary"
            >
              Open admit card
            </button>
          </div>
        </div>
      )}

      {!loading && !pageError && viewState === 'form' && (
        <form onSubmit={handleRegisterSubmit} className="card-surface p-6 flex flex-col gap-5">
          {registration?.verification === 'rejected' && registration?.reject_reason && (
            <div role="alert" className="rounded-md border border-error bg-error-tint p-4 text-error">
              <p className="text-label-md m-0">
                Previous rejection reason: {registration.reject_reason}
              </p>
            </div>
          )}

          <div>
            <h2 className="text-card-title text-ink m-0">Verify you’re a student</h2>
            <p className="text-caption text-body-light m-0">
              All five fields and a clear photo of your college ID card are required.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1">
              <label htmlFor="v-student-name" className="text-label-md text-ink">
                Your name
              </label>
              <input
                id="v-student-name"
                required
                value={form.student_name}
                onChange={updateField('student_name')}
                placeholder="Full name"
                className="input-field"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="v-id-card-name" className="text-label-md text-ink">
                Name as printed on your ID card
              </label>
              <input
                id="v-id-card-name"
                required
                value={form.id_card_name}
                onChange={updateField('id_card_name')}
                placeholder="Name on ID card"
                className="input-field"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1">
              <label htmlFor="v-student-college" className="text-label-md text-ink">
                College Name
              </label>
              <input
                id="v-student-college"
                required
                value={form.student_college}
                onChange={updateField('student_college')}
                placeholder="College Name"
                className="input-field"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="v-college-id" className="text-label-md text-ink">
                College ID number
              </label>
              <input
                id="v-college-id"
                required
                value={form.college_id_number}
                onChange={updateField('college_id_number')}
                placeholder="Roll or registration number"
                className="input-field"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="v-college-address" className="text-label-md text-ink">
              College address
            </label>
            <textarea
              id="v-college-address"
              required
              rows={2}
              value={form.college_address}
              onChange={updateField('college_address')}
              placeholder="College address"
              className="input-field"
            />
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="v-id-photo" className="text-label-md text-ink">
              Photo of your college ID card
            </label>
            <input
              id="v-id-photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handlePhotoChange}
              className="input-field"
            />
            {photo && (
              <img
                src={photo}
                alt="Preview of uploaded college ID card"
                className="max-w-xs w-full rounded-md border border-outline-variant"
              />
            )}
          </div>

          <section
            aria-labelledby="declaration-heading"
            className="rounded-md border border-outline-variant bg-paper p-5 flex flex-col gap-3"
          >
            <h3 id="declaration-heading" className="text-card-title text-ink m-0">
              Student declaration
            </h3>
            <ol className="pl-5 m-0 flex flex-col gap-2 text-caption text-body-light">
              {DECLARATION_POINTS.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ol>
            <label htmlFor="v-accept-decl" className="flex items-start gap-3 pt-2 cursor-pointer">
              <input
                id="v-accept-decl"
                type="checkbox"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
                className="mt-1 h-4 w-4"
              />
              <span className="text-label-md text-ink">
                I have read and agree to the declaration
              </span>
            </label>
          </section>

          {actionError && (
            <p role="alert" className="text-label-md text-error m-0">
              {actionError}
            </p>
          )}

          <button
            type="submit"
            disabled={!agreed || !photo || checking}
            className="btn-primary self-start"
          >
            Send for verification
          </button>
        </form>
      )}
    </div>
  );
}
