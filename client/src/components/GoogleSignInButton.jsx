import { useEffect, useRef, useState } from 'react';

/**
 * Google's official "Sign in with Google" button.
 * Unlike One Tap (google.accounts.id.prompt), it always opens the Google
 * account chooser, even if the user isn't signed in to Google yet.
 * onCredential receives the ID token to send to POST /auth/google.
 */
export default function GoogleSignInButton({ clientId, onCredential, text = 'continue_with' }) {
  const ref = useRef(null);
  const cb = useRef(onCredential);
  useEffect(() => { cb.current = onCredential; }, [onCredential]);
  const [scriptFailed, setScriptFailed] = useState(false);
  const unavailable = !clientId || scriptFailed;

  useEffect(() => {
    if (!clientId) return;
    let tries = 0;
    let timer;
    const render = () => {
      const gsi = window.google?.accounts?.id;
      if (!gsi) {
        // The Google script loads async; wait up to ~5s for it.
        if (++tries > 50) { setScriptFailed(true); return; }
        timer = setTimeout(render, 100);
        return;
      }
      gsi.initialize({ client_id: clientId, callback: (res) => cb.current(res.credential) });
      if (ref.current) {
        gsi.renderButton(ref.current, {
          type: 'standard', theme: 'outline', size: 'large', shape: 'rectangular',
          text, width: Math.min(ref.current.offsetWidth || 320, 400),
        });
      }
    };
    render();
    return () => clearTimeout(timer);
  }, [clientId, text]);

  if (unavailable) {
    return <p style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>Google sign-in is unavailable right now.</p>;
  }
  return <div ref={ref} style={{ width: '100%', display: 'flex', justifyContent: 'center', minHeight: 44 }} />;
}
