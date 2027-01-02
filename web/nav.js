const rawTitle = (document.title || '').trim();
if (rawTitle) {
  const base = rawTitle
    .replace(/^Relic\s*[·×—–-]\s*/i, '')
    .replace(/\s*[·×—–-]\s*Relic$/i, '')
    .trim();
  document.title = base ? `${base} · Relic` : 'Relic';
}

let embedded = false;
try {
  embedded = window.self !== window.top;
} catch {
  embedded = true;
}

if (!embedded && !document.querySelector('a.relic-nav')) {
  const href = location.pathname.startsWith('/relic-examples/examples/')
    ? '/relic'
    : '../../';

  const mount = () => {
    if (document.querySelector('a.relic-nav')) return;

    document.documentElement.setAttribute('data-relic-nav', '');

    if (!document.querySelector('style[data-relic-nav-style]')) {
      const style = document.createElement('style');
      style.setAttribute('data-relic-nav-style', '');
      style.textContent = `
        a.relic-nav {
          position: fixed;
          top: max(12px, env(safe-area-inset-top));
          left: max(12px, env(safe-area-inset-left));
          right: auto;
          bottom: auto;
          width: auto;
          height: auto;
          margin: 0;
          z-index: 9999;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          box-sizing: border-box;
          min-height: 44px;
          padding: 0 14px;
          border-radius: 999px;
          border: 1px solid rgba(255, 255, 255, 0.28);
          background: rgba(12, 16, 22, 0.78);
          color: #f6f7f9;
          box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
          -webkit-backdrop-filter: blur(12px);
          backdrop-filter: blur(12px);
          font: 500 14px/1 -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
          letter-spacing: -0.01em;
          text-decoration: none;
          white-space: nowrap;
          pointer-events: auto;
          touch-action: manipulation;
          transition: background 140ms ease, border-color 140ms ease;
        }
        a.relic-nav:hover {
          background: rgba(20, 26, 36, 0.92);
          border-color: rgba(255, 255, 255, 0.45);
        }
        a.relic-nav:focus-visible {
          outline: 2px solid #f6f7f9;
          outline-offset: 2px;
        }
      `;
      document.head.appendChild(style);
    }

    const link = document.createElement('a');
    link.className = 'relic-nav';
    link.href = href;
    link.setAttribute('aria-label', 'Back to Relic');
    link.textContent = '← Relic';
    document.body.appendChild(link);
  };

  if (document.body) {
    mount();
  } else {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  }
}
