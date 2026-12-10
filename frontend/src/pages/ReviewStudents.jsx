import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { API_BASE } from '../config.js';
import { api, getToken } from '../lib/api.js';
import { formatInr } from '../lib/format.js';
import { usePollingFetch } from '../lib/usePollingFetch.js';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
} from '../components/StatePanels.jsx';

function parseAutoCheck(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export default function ReviewStudents() {
  const { id } = useParams();
  const [tab, setTab] = useState('review');
  const {
    data: regPayload,
    loading,
    error,
    reload: load,
  } = usePollingFetch(`/organizer/events/${id}/registrations`, {
    intervalMs: 8000,
    initialValue: { registrations: [] },
  });
  const registrations = regPayload?.registrations || [];
  const customFields = regPayload?.custom_fields || [];
  const customFieldLabels = new Map(customFields.map((f) => [f.id, f.label]));
  const [selectedIds, setSelectedIds] = useState([]);
  const [statusMsg, setStatusMsg] = useState('');

  const [rejectingId, setRejectingId] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rowError, setRowError] = useState('');
  const [modalData, setModalData] = useState(null);
  const closeBtnRef = useRef(null);
  const previousFocusRef = useRef(null);

  const closeModal = () => {
    setModalData(null);
    const trigger = previousFocusRef.current;
    previousFocusRef.current = null;
    requestAnimationFrame(() => trigger?.focus?.());
  };

  useEffect(() => {
    if (!modalData) return;
    closeBtnRef.current?.focus();
    const onKeyDown = (e) => {
      if (e.key === 'Escape') closeModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalData]);

  const flagCount = (r) => parseAutoCheck(r.auto_check)?.flags?.length || 0;
  const needsReview = registrations
    .filter((r) => r.verification === 'pending')
    .sort((a, b) => flagCount(b) - flagCount(a) || b.id - a.id);
  const autoApproved = registrations.filter((r) => r.review_method === 'auto');
  const currentList =
    tab === 'review' ? needsReview : tab === 'auto' ? autoApproved : registrations;

  const pendingIds = needsReview.map((r) => r.id);
  const chosenIds = selectedIds.filter((x) => pendingIds.includes(x));

  const toggleSelect = (regId) => {
    setSelectedIds((prev) =>
      prev.includes(regId) ? prev.filter((x) => x !== regId) : [...prev, regId]
    );
  };

  const handleBulkApprove = async () => {
    if (!chosenIds.length) return;
    setRowError('');
    setStatusMsg('');
    try {
      const data = await api(`/organizer/events/${id}/review-bulk`, {
        method: 'POST',
        body: { ids: chosenIds },
      });
      setSelectedIds([]);
      setStatusMsg(`${data.approved} approved`);
      load(true);
    } catch (err) {
      setRowError(err.message);
    }
  };

  const handleReview = async (regId, decision, reason = '') => {
    setRowError('');
    setStatusMsg('');
    if (decision === 'reject' && !reason.trim()) {
      setRowError('Add a short reason so the student knows what to fix.');
      return;
    }
    try {
      await api(`/organizer/registrations/${regId}/review`, {
        method: 'POST',
        body: { decision, reason },
      });
      setRejectingId(null);
      setRejectReason('');
      setStatusMsg(decision === 'approve' ? 'Student approved.' : 'Rejection sent.');
      load(true);
    } catch (err) {
      setRowError(err.message);
    }
  };

  const openIdCard = async (reg) => {
    setRowError('');
    previousFocusRef.current = document.activeElement;
    try {
      const data = await api(`/organizer/registrations/${reg.id}/id-card`);
      setModalData({ studentName: reg.student_name, image: data.image });
    } catch (err) {
      previousFocusRef.current = null;
      setRowError(err.message);
    }
  };

  const handleExportCsv = async () => {
    setRowError('');
    try {
      const token = getToken();
      const res = await fetch(`${API_BASE}/organizer/events/${id}/registrations.csv`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Could not export CSV');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `event-${id}-registrations.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setStatusMsg('Attendee CSV downloaded.');
    } catch (err) {
      setRowError(err.message);
    }
  };

  return (
    <div className="max-w-container mx-auto px-4 sm:px-6 py-10 sm:py-14 flex flex-col gap-6">
      <Link to="/organizer" className="text-label-md text-ink underline self-start">
        Back to dashboard
      </Link>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-page-title text-ink m-0">Review students</h1>
        <div className="flex flex-wrap items-center gap-3">
          {registrations.length > 0 && (
            <button type="button" onClick={handleExportCsv} className="btn-outline">
              Export CSV
            </button>
          )}
          {tab === 'review' && needsReview.length > 0 && (
            <>
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(
                    chosenIds.length === pendingIds.length ? [] : pendingIds
                  )
                }
                className="btn-outline"
              >
                {chosenIds.length === pendingIds.length ? 'Clear selection' : 'Select all'}
              </button>
              <button
                type="button"
                disabled={!chosenIds.length}
                onClick={handleBulkApprove}
                className="btn-primary"
              >
                Approve selected ({chosenIds.length})
              </button>
            </>
          )}
        </div>
      </div>

      <div role="tablist" aria-label="Student review tabs" className="flex flex-wrap gap-2">
        {[
          ['review', `Needs review (${needsReview.length})`],
          ['auto', `Auto-approved (${autoApproved.length})`],
          ['all', `All (${registrations.length})`],
        ].map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={tab === key ? 'btn-secondary' : 'btn-outline'}
          >
            {label}
          </button>
        ))}
      </div>

      {statusMsg && (
        <p
          role="status"
          aria-live="polite"
          className="rounded-md bg-success-tint text-on-success-tint px-4 py-2 text-label-md m-0 self-start"
        >
          {statusMsg}
        </p>
      )}
      {rowError && (
        <p role="alert" className="text-label-md text-error m-0">
          {rowError}
        </p>
      )}

      {loading && <LoadingState label="Loading registrations…" />}
      {!loading && error && <ErrorState message={error} onRetry={() => load(false)} />}
      {!loading && !error && currentList.length === 0 && (
        <EmptyState
          title="No student registrations in this tab"
          description="Matching student submissions will appear here automatically."
        />
      )}

      {!loading && !error && currentList.length > 0 && (
        <div className="flex flex-col gap-4">
          {currentList.map((r) => {
            const auto = parseAutoCheck(r.auto_check);
            const paid = r.status === 'confirmed';
            const differs =
              r.student_name &&
              r.id_card_name &&
              r.student_name.trim().toLowerCase() !== r.id_card_name.trim().toLowerCase();
            const badgeLabel = paid
              ? 'Paid'
              : r.verification === 'approved'
                ? 'Approved, payment pending'
                : r.verification === 'rejected'
                  ? 'Rejected'
                  : 'Needs review';

            return (
              <article key={r.id} className="card-surface p-6 flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    {tab === 'review' && r.verification === 'pending' && (
                      <input
                        type="checkbox"
                        checked={chosenIds.includes(r.id)}
                        onChange={() => toggleSelect(r.id)}
                        aria-label={`Select ${r.student_name}`}
                        className="h-4 w-4"
                      />
                    )}
                    <h2 className="text-card-title text-ink m-0">{r.student_name}</h2>
                    <StatusBadge
                      label={badgeLabel}
                      tone={
                        paid || r.verification === 'approved'
                          ? 'ok'
                          : r.verification === 'rejected'
                            ? 'error'
                            : 'neutral'
                      }
                    />
                    {differs && <StatusBadge label="Name differs from ID" tone="dark" />}
                    {r.review_method === 'auto' && (
                      <StatusBadge label="Auto-approved" tone="ok" />
                    )}
                  </div>

                  {paid && (
                    <span className="text-label-md text-ink">
                      {formatInr(r.amount)} · <code>{r.ticket_code}</code>
                      {r.checked_in === 1 ? ' · Checked in' : ''}
                    </span>
                  )}
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 m-0">
                  <div>
                    <dt className="text-caption text-body-light">Name on ID card</dt>
                    <dd className="text-label-md text-ink m-0">{r.id_card_name}</dd>
                  </div>
                  <div>
                    <dt className="text-caption text-body-light">College</dt>
                    <dd className="text-label-md text-ink m-0">{r.student_college}</dd>
                  </div>
                  <div>
                    <dt className="text-caption text-body-light">College ID number</dt>
                    <dd className="text-label-md text-ink m-0">{r.college_id_number}</dd>
                  </div>
                  <div>
                    <dt className="text-caption text-body-light">College address</dt>
                    <dd className="text-label-md text-ink m-0">{r.college_address}</dd>
                  </div>
                  <div>
                    <dt className="text-caption text-body-light">Contact</dt>
                    <dd className="text-label-md text-ink m-0">
                      {r.attendee_email}
                      {r.attendee_phone ? ` · ${r.attendee_phone}` : ''}
                    </dd>
                  </div>
                  {r.razorpay_payment_id && (
                    <div>
                      <dt className="text-caption text-body-light">Payment ID</dt>
                      <dd className="text-label-md text-ink m-0">{r.razorpay_payment_id}</dd>
                    </div>
                  )}
                </dl>

                {r.custom_responses &&
                  typeof r.custom_responses === 'object' &&
                  Object.keys(r.custom_responses).length > 0 && (
                    <div className="rounded-md border border-outline-variant bg-surface-container p-4 flex flex-col gap-2">
                      <h3 className="text-caption font-semibold uppercase tracking-wide text-body-light m-0">
                        Custom registration answers
                      </h3>
                      <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 m-0">
                        {Object.entries(r.custom_responses).map(([key, val]) => {
                          const label = customFieldLabels.get(key) || key;
                          const display =
                            typeof val === 'boolean' ? (val ? 'Yes' : 'No') : String(val);
                          const isHttpUrl =
                            typeof val === 'string' && /^https?:\/\//i.test(val);
                          return (
                            <div key={key}>
                              <dt className="text-caption text-body-light">{label}</dt>
                              <dd className="text-label-md text-ink m-0 break-words">
                                {isHttpUrl ? (
                                  <a
                                    href={val}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-ink underline"
                                  >
                                    {display}
                                  </a>
                                ) : (
                                  display
                                )}
                              </dd>
                            </div>
                          );
                        })}
                      </dl>
                    </div>
                  )}

                {auto?.flags?.length > 0 && (
                  <ul className="pl-5 m-0 text-caption text-error flex flex-col gap-1">
                    {auto.flags.map((flag) => (
                      <li key={flag}>{flag}</li>
                    ))}
                  </ul>
                )}

                {auto?.extracted && (
                  <p className="text-caption text-body-light m-0">
                    Read from the card:{' '}
                    {[
                      auto.extracted.name,
                      auto.extracted.college_name,
                      auto.extracted.id_number,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'nothing readable'}
                  </p>
                )}

                {r.verification === 'rejected' && r.reject_reason && (
                  <p className="text-caption text-error m-0">
                    Rejected: {r.reject_reason}
                  </p>
                )}

                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => openIdCard(r)}
                    className="btn-outline"
                  >
                    View ID card
                  </button>
                  {!paid && r.verification !== 'approved' && (
                    <button
                      type="button"
                      onClick={() => handleReview(r.id, 'approve')}
                      className="btn-secondary"
                    >
                      Approve
                    </button>
                  )}
                  {!paid && r.verification !== 'rejected' && rejectingId !== r.id && (
                    <button
                      type="button"
                      onClick={() => {
                        setRejectingId(r.id);
                        setRejectReason('');
                      }}
                      className="btn-outline"
                    >
                      Reject
                    </button>
                  )}
                </div>

                {rejectingId === r.id && (
                  <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end pt-2">
                    <div className="flex-1 flex flex-col gap-1">
                      <label htmlFor={`reject-${r.id}`} className="text-label-md text-ink">
                        Reason for rejection
                      </label>
                      <input
                        id={`reject-${r.id}`}
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Add a short reason"
                        className="input-field"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleReview(r.id, 'reject', rejectReason)}
                      className="btn-secondary"
                    >
                      Send rejection
                    </button>
                    <button
                      type="button"
                      onClick={() => setRejectingId(null)}
                      className="btn-outline"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {modalData && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="id-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
          className="fixed inset-0 z-50 bg-ink/75 flex items-center justify-center p-4 sm:p-6"
        >
          <div className="card-surface p-6 max-w-lg w-full flex flex-col gap-4">
            <div className="flex items-center justify-between gap-4">
              <h2 id="id-modal-title" className="text-card-title text-ink m-0">
                ID card of {modalData.studentName}
              </h2>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={closeModal}
                className="btn-outline"
              >
                Close
              </button>
            </div>
            <img
              src={modalData.image}
              alt={`Uploaded college ID card of ${modalData.studentName}`}
              className="w-full max-h-[70vh] object-contain rounded-md border border-outline-variant"
            />
          </div>
        </div>
      )}
    </div>
  );
}
