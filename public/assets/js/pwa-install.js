/**
 * PWA Install Prompt
 * Shows an install banner when the app is installable, not previously dismissed,
 * and the user is on a desktop device.
 * Mobile and tablet devices (including iOS) are intentionally excluded.
 */

'use strict';
(function () {
  const DISMISSED_KEY = 'ef_pwa_install_dismissed';
  const BANNER_ID = 'ef-pwa-install-banner';
  const V3_PREVIEW_PATHS = new Set([
    '/home-v3',
    '/home-v3.html',
    '/home-v3-preview',
    '/home-v3-preview.html',
  ]);

  function isInstallPromptSuppressed() {
    const path = window.location.pathname.replace(/\/+$/, '') || '/';
    const isV3Preview = V3_PREVIEW_PATHS.has(path);
    const hasV3BodyClass = document.body && document.body.classList.contains('home-v3-page');

    return isV3Preview || hasV3BodyClass;
  }

  /**
   * Returns true only on desktop devices.
   * Uses the repo's documented breakpoint (desktop > 768px) as the primary check,
   * with a secondary UA check to block tablets/phones even on wide viewports.
   */
  function isDesktopInstallAllowed() {
    // Consistent with repo breakpoint docs: Desktop > 768px
    const isDesktopWidth = window.matchMedia('(min-width: 769px)').matches;

    // Block common mobile/tablet UAs even if viewport appears wide.
    // Note: UA sniffing is a best-effort heuristic and may not cover all devices.
    const ua = navigator.userAgent || '';
    const isMobileUA = /iPad|iPhone|iPod|Android/i.test(ua);

    return isDesktopWidth && !isMobileUA;
  }

  /**
   * Returns true if the app is already running in standalone mode.
   * This covers both standard display-mode and the iOS Safari navigator.standalone flag.
   */
  function isAlreadyInstalled() {
    // Standard PWA display mode check
    if (window.matchMedia('(display-mode: standalone)').matches) {
      return true;
    }
    // iOS Safari standalone fallback
    if (navigator.standalone === true) {
      return true;
    }
    return false;
  }

  // Bail if already dismissed
  function isDismissed() {
    try {
      return localStorage.getItem(DISMISSED_KEY) === 'true';
    } catch (_) {
      return false;
    }
  }

  function markDismissed() {
    try {
      localStorage.setItem(DISMISSED_KEY, 'true');
    } catch (_) {
      // ignore storage errors
    }
  }

  function removeBanner() {
    const banner = document.getElementById(BANNER_ID);
    if (banner) {
      banner.remove();
    }
    document.body.classList.remove('ef-pwa-banner-visible');
  }

  function injectStyles() {
    if (document.getElementById('ef-pwa-install-styles')) {
      return;
    }
    const style = document.createElement('style');
    style.id = 'ef-pwa-install-styles';
    style.textContent = `
      :root {
        --ef-pwa-banner-height: 80px;
      }
      #ef-pwa-install-banner {
        position: fixed;
        bottom: 1rem;
        left: 50%;
        transform: translateX(-50%);
        /*
         * z-index: 8000 — below cookie consent (z-index: 9999 in components.css)
         * so the consent dialog always renders above the install banner and its
         * buttons remain clickable regardless of which element was inserted into
         * the DOM last.
         */
        z-index: 8000;
        display: flex;
        align-items: center;
        gap: 0.75rem;
        background: #0B8073;
        color: #fff;
        padding: 0.75rem 1.25rem;
        border-radius: 0.75rem;
        box-shadow: 0 4px 20px rgba(0,0,0,0.25);
        font-family: inherit;
        font-size: 0.875rem;
        max-width: calc(100vw - 2rem);
        width: max-content;
        animation: ef-pwa-slide-up 0.3s ease;
      }
      @keyframes ef-pwa-slide-up {
        from { opacity: 0; transform: translateX(-50%) translateY(1rem); }
        to   { opacity: 1; transform: translateX(-50%) translateY(0); }
      }
      #ef-pwa-install-banner .ef-pwa-icon {
        font-size: 1.5rem;
        flex-shrink: 0;
      }
      #ef-pwa-install-banner .ef-pwa-text {
        flex: 1;
      }
      #ef-pwa-install-banner .ef-pwa-text strong {
        display: block;
        font-weight: 600;
      }
      #ef-pwa-install-banner .ef-pwa-install-btn {
        background: #fff;
        color: #0B8073;
        border: none;
        border-radius: 0.5rem;
        padding: 0.4rem 0.9rem;
        font-weight: 600;
        cursor: pointer;
        font-size: 0.8125rem;
        white-space: nowrap;
        flex-shrink: 0;
        transition: background 0.15s ease;
      }
      #ef-pwa-install-banner .ef-pwa-install-btn:hover {
        background: #e6f4f2;
      }
      #ef-pwa-install-banner .ef-pwa-dismiss-btn {
        background: transparent;
        color: rgba(255,255,255,0.8);
        border: none;
        cursor: pointer;
        font-size: 1.125rem;
        padding: 0 0.25rem;
        flex-shrink: 0;
        line-height: 1;
        transition: color 0.15s ease;
      }
      #ef-pwa-install-banner .ef-pwa-dismiss-btn:hover {
        color: #fff;
      }
      @media (max-width: 768px) {
        #ef-pwa-install-banner {
          display: none !important;
        }
      }
      @media (min-width: 769px) {
        body.ef-pwa-banner-visible {
          padding-bottom: calc(var(--ef-pwa-banner-height) + env(safe-area-inset-bottom, 0px));
        }
      }
      @media (prefers-reduced-motion: reduce) {
        #ef-pwa-install-banner {
          animation: none;
        }
        #ef-pwa-install-banner .ef-pwa-install-btn,
        #ef-pwa-install-banner .ef-pwa-dismiss-btn {
          transition: none;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function createBanner(onInstall, onDismiss) {
    if (isInstallPromptSuppressed()) {
      return null;
    }

    injectStyles();
    const banner = document.createElement('div');
    banner.id = BANNER_ID;
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', 'Install Event-Flow.co.uk app');
    banner.innerHTML = `
      <span class="ef-pwa-icon" aria-hidden="true">📲</span>
      <span class="ef-pwa-text">
        <strong>Install Event-Flow.co.uk</strong>
        Install on your computer for quick access
      </span>
      <button class="ef-cta ef-pwa-install-btn" type="button">Install</button>
      <button class="ef-cta ef-pwa-dismiss-btn" type="button" aria-label="Dismiss install prompt">✕</button>
    `;
    banner.querySelector('.ef-pwa-install-btn').addEventListener('click', onInstall);
    banner.querySelector('.ef-pwa-dismiss-btn').addEventListener('click', onDismiss);
    document.body.appendChild(banner);
    document.body.classList.add('ef-pwa-banner-visible');
    return banner;
  }

  // Standard (Chrome/desktop) flow
  let deferredPrompt = null;

  window.addEventListener('beforeinstallprompt', e => {
    if (isInstallPromptSuppressed()) {
      e.preventDefault();
      return;
    }

    // Only show the install banner on desktop devices
    if (!isDesktopInstallAllowed()) {
      return;
    }

    // Don't show if already installed in standalone mode
    if (isAlreadyInstalled()) {
      return;
    }

    if (isDismissed()) {
      return;
    }

    // Prevent the default mini-infobar
    e.preventDefault();
    deferredPrompt = e;

    createBanner(
      // Install button
      () => {
        removeBanner();
        if (deferredPrompt) {
          deferredPrompt.prompt();
          deferredPrompt.userChoice
            .then(choiceResult => {
              if (choiceResult.outcome === 'accepted') {
                markDismissed();
              }
              deferredPrompt = null;
            })
            .catch(() => {
              deferredPrompt = null;
            });
        }
      },
      // Dismiss button
      () => {
        markDismissed();
        removeBanner();
      }
    );
  });
})();
