import { useEffect, useState } from 'react';
import { startRegistration, browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { KeyRound, Plus, Trash2, Pencil, Check, X, ShieldAlert, CheckCircle } from 'lucide-react';
import client from '../../api/client';

function guessDeviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android device';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  return 'Passkey';
}

const fmt = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never');

export default function PasskeyManager() {
  const [passkeys, setPasskeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const supported = browserSupportsWebAuthn();

  const load = () =>
    client.get('/auth/passkeys')
      .then((res) => setPasskeys(res.data.data.passkeys))
      .catch((err) => setMessage({ type: 'error', text: err.response?.data?.message || 'Could not load passkeys' }))
      .finally(() => setLoading(false));

  useEffect(() => {
    load();
  }, []);

  const flash = (type, text) => {
    setMessage({ type, text });
    if (type === 'success') setTimeout(() => setMessage(null), 3000);
  };

  const handleAdd = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const opts = await client.post('/auth/passkey/register/options');
      const attestation = await startRegistration({ optionsJSON: opts.data.data });
      await client.post('/auth/passkey/register/verify', { response: attestation, name: guessDeviceName() });
      await load();
      flash('success', 'Passkey added. You can now sign in with it.');
    } catch (err) {
      if (err.name === 'NotAllowedError') flash('error', 'Passkey creation was cancelled.');
      else if (err.name === 'InvalidStateError') flash('error', 'This device already has a passkey for your account.');
      else flash('error', err.response?.data?.message || err.message || 'Could not add passkey');
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (id) => {
    try {
      await client.patch(`/auth/passkeys/${id}`, { name: editName });
      setEditingId(null);
      await load();
    } catch (err) {
      flash('error', err.response?.data?.message || 'Could not rename passkey');
    }
  };

  const handleDelete = async (pk) => {
    if (!window.confirm(`Remove "${pk.name}"? You won't be able to sign in with it anymore.`)) return;
    try {
      await client.delete(`/auth/passkeys/${pk.id}`);
      await load();
      flash('success', 'Passkey removed.');
    } catch (err) {
      flash('error', err.response?.data?.message || 'Could not remove passkey');
    }
  };

  const inputStyle = { padding: '6px 10px', border: '1px solid var(--card-border)', borderRadius: 'var(--input-radius)', background: 'var(--input-bg)', fontSize: 13 };

  return (
    <div className="card animate-fade-in">
      <div className="card-body">
        <h3 className="heading-3" style={{ marginBottom: 4, display: 'flex', alignItems: 'center', gap: 8 }}>
          <KeyRound size={20} color="var(--accent-primary-dark)" />
          Passkeys
        </h3>
        <p className="caption" style={{ marginBottom: 20 }}>
          Sign in with Face ID, Touch ID, Windows Hello or your device PIN instead of a password.
        </p>

        {message && (
          <div style={{
            background: message.type === 'success' ? 'var(--accent-success-bg)' : 'var(--accent-danger-bg)',
            border: `1px solid ${message.type === 'success' ? 'var(--accent-primary-light)' : 'var(--accent-danger-light)'}`,
            color: message.type === 'success' ? 'var(--accent-primary-dark)' : 'var(--accent-danger)',
            padding: 12, borderRadius: 8, fontSize: 13, marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8,
          }}>
            {message.type === 'success' ? <CheckCircle size={16} /> : <ShieldAlert size={16} />} {message.text}
          </div>
        )}

        {!supported && (
          <p className="caption" style={{ marginBottom: 16, color: 'var(--accent-danger)' }}>
            This browser doesn't support passkeys.
          </p>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 20, maxWidth: 600 }}>
          {loading ? (
            <p className="caption">Loading…</p>
          ) : passkeys.length === 0 ? (
            <p className="caption">You haven't added any passkeys yet.</p>
          ) : passkeys.map((pk) => (
            <div key={pk.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', border: '1px solid var(--card-border)', borderRadius: 8 }}>
              <KeyRound size={18} color="var(--text-muted)" />
              <div style={{ flex: 1, minWidth: 0 }}>
                {editingId === pk.id ? (
                  <input autoFocus value={editName} maxLength={100} onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleRename(pk.id); if (e.key === 'Escape') setEditingId(null); }}
                    style={{ ...inputStyle, width: '100%' }} />
                ) : (
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{pk.name}</div>
                )}
                <div className="caption">Added {fmt(pk.created_at)} · Last used {fmt(pk.last_used_at)}</div>
              </div>
              {editingId === pk.id ? (
                <>
                  <button className="btn btn-secondary" title="Save" onClick={() => handleRename(pk.id)} style={{ padding: 6 }}><Check size={14} /></button>
                  <button className="btn btn-secondary" title="Cancel" onClick={() => setEditingId(null)} style={{ padding: 6 }}><X size={14} /></button>
                </>
              ) : (
                <>
                  <button className="btn btn-secondary" title="Rename" onClick={() => { setEditingId(pk.id); setEditName(pk.name); }} style={{ padding: 6 }}><Pencil size={14} /></button>
                  <button className="btn btn-secondary" title="Remove" onClick={() => handleDelete(pk)} style={{ padding: 6, color: 'var(--accent-danger)' }}><Trash2 size={14} /></button>
                </>
              )}
            </div>
          ))}
        </div>

        <button className="btn btn-dark" onClick={handleAdd} disabled={busy || !supported} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Plus size={16} /> {busy ? 'Waiting for your device…' : 'Add a passkey'}
        </button>
      </div>
    </div>
  );
}
