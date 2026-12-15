/**
 * Profile Customization Page
 * Handles loading, live preview, validation and saving for supplier profile customization.
 */

'use strict';
(function () {
  // Presets, category accents and the effective-theme resolver are shared with the
  // public profile and the inline editor; see assets/js/shared/supplier-theme-core.js.
  const sharedTheme = window.EFSupplierTheme;
  const DEFAULT_COLOR = sharedTheme.DEFAULT_THEME_COLOR;
  const HEX_RE = /^#[0-9A-F]{6}$/i;
  const SOCIAL_PLATFORMS = ['facebook', 'instagram', 'twitter', 'linkedin', 'youtube', 'tiktok'];
  const SOCIAL_LABELS = {
    facebook: 'Facebook',
    instagram: 'Instagram',
    twitter: 'X / Twitter',
    linkedin: 'LinkedIn',
    youtube: 'YouTube',
    tiktok: 'TikTok',
  };

  const SOCIAL_ICONS = {
    facebook:
      '<svg viewBox="0 0 24 24" fill="#3b5998" width="10" height="10"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg>',
    instagram:
      '<svg viewBox="0 0 24 24" fill="none" stroke="#e1306c" stroke-width="2" width="10" height="10"><rect x="2" y="2" width="20" height="20" rx="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg>',
    twitter:
      '<svg viewBox="0 0 24 24" fill="#000" width="9" height="9"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>',
    linkedin:
      '<svg viewBox="0 0 24 24" fill="#0a66c2" width="10" height="10"><path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z"/><rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/></svg>',
    youtube:
      '<svg viewBox="0 0 24 24" fill="none" width="10" height="10"><path d="M22.54 6.42a2.78 2.78 0 0 0-1.95-1.96C18.88 4 12 4 12 4s-6.88 0-8.59.46A2.78 2.78 0 0 0 1.46 6.42 29 29 0 0 0 1 12a29 29 0 0 0 .46 5.58A2.78 2.78 0 0 0 3.41 19.6C5.12 20 12 20 12 20s6.88 0 8.59-.46a2.78 2.78 0 0 0 1.95-1.95A29 29 0 0 0 23 12a29 29 0 0 0-.46-5.58z" fill="#ff0000"/><polygon points="9.75 15.02 15.5 12 9.75 8.98 9.75 15.02" fill="#fff"/></svg>',
    tiktok:
      '<svg viewBox="0 0 24 24" fill="#000" width="9" height="9"><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.34 6.34 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.33-6.34l.04-8.95a8.16 8.16 0 0 0 4.77 1.52V4.43a4.85 4.85 0 0 1-1.04-.74z"/></svg>',
  };

  const THEME_CONTROL_SELECTOR = '[name="themeMode"], #sup-theme-color, #sup-theme-color-hex';

  let currentEditingSupplierId = null;
  let suppliers = [];
  let dirty = false;
  let initialising = false;
  let themeSelectionChanged = false;
  // The theme being edited. `themeColor` and `heroPreset` are remembered across mode
  // switches so flipping back to a mode restores that mode's last choice.
  const theme = { mode: 'automatic', heroPreset: null, themeColor: DEFAULT_COLOR };
  let customColorChosen = false;
  let editingCategory = '';

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    if (!str) {
      return '';
    }
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function readCookie(name) {
    if (!name || typeof document === 'undefined') {
      return '';
    }
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`));
    return match ? decodeURIComponent(match[1]) : '';
  }

  function getExistingCsrfToken() {
    const cookieToken = readCookie('csrf') || readCookie('csrfToken');
    if (cookieToken) {
      return cookieToken;
    }

    // Double-submit CSRF requires the cookie as well as the header. Avoid
    // trusting stale globals before the readable cookie has been checked.
    return (
      window.EventFlowCsrf?.get?.() ||
      window.__CSRF_TOKEN__ ||
      window.csrfToken ||
      document.querySelector('meta[name="csrf-token"]')?.content ||
      ''
    );
  }

  function storeCsrfToken(token) {
    if (!token) {
      return;
    }
    window.__CSRF_TOKEN__ = token;
    window.csrfToken = token;
  }

  function setStatus(message, type = 'muted') {
    const statusEl = $('sup-status');
    if (!statusEl) {
      return;
    }
    statusEl.textContent = message || '';
    const colours = {
      success: '#0b8073',
      error: '#dc2626',
      muted: '#667085',
      warning: '#b45309',
    };
    statusEl.style.color = colours[type] || colours.muted;
  }

  function notify(type, message) {
    const dispatcher = window.NotificationDispatcher;
    if (dispatcher && typeof dispatcher[type] === 'function') {
      dispatcher[type](message);
      return;
    }
    setStatus(message, type === 'success' ? 'success' : type === 'error' ? 'error' : 'muted');
  }

  async function api(path, opts = {}) {
    const options = {
      ...opts,
      credentials: opts.credentials || 'include',
    };
    const response = await fetch(path, options);
    if (!response.ok) {
      let message = 'Request failed';
      try {
        const errorBody = await response.json();
        message = errorBody.error || errorBody.message || message;
      } catch (_) {
        message = response.statusText || message;
      }
      throw new Error(message);
    }
    if (response.status === 204) {
      return {};
    }
    return response.json();
  }

  async function ensureCsrfToken() {
    const existing = getExistingCsrfToken();
    if (existing) {
      storeCsrfToken(existing);
      return existing;
    }

    const endpoints = ['/api/csrf-token', '/api/v1/csrf-token'];
    const failures = [];
    for (const endpoint of endpoints) {
      try {
        const response = await fetch(endpoint, { credentials: 'include' });
        if (!response.ok) {
          failures.push(`${endpoint}: ${response.status}`);
          continue;
        }
        const data = await response.json();
        const token = data?.csrfToken || data?.token;
        if (token) {
          storeCsrfToken(token);
          return token;
        }
        failures.push(`${endpoint}: missing token`);
      } catch (error) {
        failures.push(`${endpoint}: ${error.message || 'request failed'}`);
      }
    }
    console.warn('Failed to resolve CSRF token for profile customisation', failures);
    throw new Error('Failed to fetch CSRF token');
  }

  function injectPolishStyles() {
    if ($('pc-customization-runtime-polish')) {
      return;
    }
    const style = document.createElement('style');
    style.id = 'pc-customization-runtime-polish';
    style.textContent = `
      #main-content.section { padding-top: 2rem; }
      #main-content > .container { max-width: 1180px; }
      .supplier-breadcrumb { margin-bottom: 1rem; }
      .supplier-breadcrumb-link {
        display: inline-flex;
        align-items: center;
        gap: .35rem;
        min-height: 38px;
        padding: .48rem .82rem;
        border: 1px solid rgba(11,128,115,.14);
        border-radius: 999px;
        background: rgba(255,255,255,.78);
        box-shadow: 0 8px 22px rgba(15,23,42,.06), inset 0 1px 0 rgba(255,255,255,.9);
        color: #0b8073;
        font-weight: 700;
        text-decoration: none;
      }
      .pc-header-card {
        position: relative;
        overflow: hidden;
        border: 1px solid rgba(11,128,115,.16);
        background:
          radial-gradient(circle at 8% 0%, rgba(19,182,162,.12), transparent 35%),
          linear-gradient(135deg, rgba(255,255,255,.94), rgba(240,253,249,.86));
        box-shadow: 0 18px 46px rgba(15, 23, 42, .08), inset 0 1px 0 rgba(255,255,255,.92);
      }
      .pc-header-card::after {
        content: '';
        position: absolute;
        inset: auto -8rem -9rem auto;
        width: 18rem;
        height: 18rem;
        border-radius: 999px;
        background: rgba(11,128,115,.07);
        pointer-events: none;
      }
      .pc-header-card .supplier-page-title {
        color: #0f172a !important;
        letter-spacing: -0.035em;
      }
      .pc-header-card .supplier-page-subtitle { color: #667085 !important; }
      .pc-header-actions .cta { box-shadow: 0 10px 24px rgba(15,23,42,.08); }
      .pc-selector-card { margin-bottom: 1rem; border: 1px solid rgba(11,128,115,.12); }
      .pc-layout { align-items: start; }
      .pc-form-col { min-width: 0; }
      .pc-step {
        border-color: rgba(11,128,115,.12);
        box-shadow: 0 12px 34px rgba(15,23,42,.055), inset 0 1px 0 rgba(255,255,255,.92);
      }
      .pc-step:hover { transform: translateY(-1px); }
      .pc-step-desc { max-width: 72ch; color: #64748b; }
      .pc-step-header { border-bottom-color: rgba(11,128,115,.09); }
      .pc-step-num { box-shadow: 0 8px 18px rgba(11,128,115,.22); }
      .pc-banner-zone {
        isolation: isolate;
        min-height: 148px;
        display: grid;
        place-items: center;
      }
      .pc-banner-zone:focus-visible,
      #select-stock-photo-btn:focus-visible,
      .color-preset:focus-visible,
      #pc-save-bar-save:focus-visible,
      #pc-save-bar-discard:focus-visible,
      #sup-save-btn:focus-visible,
      #reset-theme-color:focus-visible {
        outline: 3px solid rgba(11,128,115,.28);
        outline-offset: 3px;
      }
      .pc-banner-zone.has-image { border-style: solid; background: rgba(11,128,115,.045); }
      .photo-preview-grid:empty { display: none; }
      .photo-preview-grid:not(:empty) { display: grid; grid-template-columns: minmax(0, 1fr); gap: .75rem; }
      .photo-preview-item-inner {
        position: relative;
        overflow: hidden;
        border-radius: 18px;
        border: 1px solid rgba(15,23,42,.08);
        box-shadow: 0 14px 34px rgba(15,23,42,.12);
      }
      .photo-preview-img { width: 100%; height: 168px; object-fit: cover; display: block; }
      .photo-preview-remove {
        position: absolute;
        top: .55rem;
        right: .55rem;
        width: 32px;
        height: 32px;
        border: 0;
        border-radius: 999px;
        background: rgba(17,24,39,.76);
        color: #fff;
        cursor: pointer;
        display: grid;
        place-items: center;
        box-shadow: 0 8px 18px rgba(0,0,0,.18);
      }
      .pc-color-row { gap: .72rem; }
      .color-preset {
        position: relative;
        width: 32px !important;
        height: 32px !important;
        border: 2px solid rgba(255,255,255,.95) !important;
        box-shadow: 0 7px 16px rgba(15,23,42,.14) !important;
        transition: transform .18s ease, box-shadow .18s ease;
      }
      .color-preset:hover { transform: translateY(-1px); }
      .color-preset.active {
        transform: translateY(-1px) scale(1.04);
        box-shadow: 0 9px 22px rgba(15,23,42,.16), 0 0 0 5px rgba(11,128,115,.10) !important;
      }
      .color-preset.active::after {
        content: '';
        position: absolute;
        inset: -7px;
        border-radius: 999px;
        border: 2px solid rgba(11,128,115,.72);
        box-shadow: 0 0 0 3px rgba(11,128,115,.09), 0 0 18px rgba(11,128,115,.22);
        pointer-events: none;
        animation: pcColorRingGlow 1.9s ease-in-out infinite;
      }
      @keyframes pcColorRingGlow {
        0%, 100% { opacity: .78; transform: scale(.98); }
        50% { opacity: 1; transform: scale(1.04); }
      }
      .color-picker-group {
        align-items: center;
        gap: .7rem;
        padding: .72rem;
        border: 1px solid rgba(11,128,115,.10);
        border-radius: 14px;
        background: rgba(255,255,255,.72);
        width: max-content;
        max-width: 100%;
      }
      .color-preview-card {
        overflow: hidden;
        border-radius: 16px;
        border: 1px solid rgba(15,23,42,.08);
        box-shadow: 0 10px 26px rgba(15,23,42,.06);
      }
      .pc-social-grid { grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
      .pc-social-item { min-height: 52px; border-color: rgba(15,23,42,.08); }
      .pc-social-item:hover { border-color: rgba(11,128,115,.32); background: rgba(255,255,255,.96); }
      .pc-social-input { min-height: 32px; }
      .pc-sidebar { z-index: 5; }
      .pc-completion,
      .pc-preview-card,
      .pc-sidebar > .pc-step {
        border-color: rgba(11,128,115,.13);
        box-shadow: 0 16px 38px rgba(15,23,42,.07), inset 0 1px 0 rgba(255,255,255,.9);
      }
      .pc-preview-card { overflow: hidden; }
      .pc-preview-banner::after {
        content: '';
        position: absolute;
        inset: 0;
        background: linear-gradient(180deg, transparent, rgba(15,23,42,.20));
        pointer-events: none;
      }
      .pc-preview-body { background: linear-gradient(180deg, rgba(255,255,255,.96), rgba(248,250,252,.94)); }
      .pc-preview-body .pc-preview-name {
        color: #0f172a !important;
        text-shadow: none !important;
      }
      .pc-preview-body .pc-preview-tagline {
        color: #64748b !important;
        text-shadow: none !important;
      }
      .pc-preview-placeholder {
        font-size: .74rem;
        color: #94a3b8;
        line-height: 1.45;
        margin: .25rem 0 .5rem;
      }
      .pc-preview-footer { background: rgba(248,250,252,.92); }
      .pc-save-bar {
        left: 50% !important;
        right: auto !important;
        bottom: 16px !important;
        width: min(940px, calc(100% - 32px)) !important;
        border: 1px solid rgba(11,128,115,.14) !important;
        border-radius: 18px !important;
        box-shadow: 0 18px 44px rgba(15,23,42,.16), inset 0 1px 0 rgba(255,255,255,.9) !important;
        transform: translate(-50%, calc(100% + 32px)) !important;
      }
      .pc-save-bar.pc-save-bar--visible { transform: translate(-50%, 0) !important; }
      .pc-save-bar button:disabled,
      #sup-save-btn:disabled { opacity: .65; cursor: wait; }
      .pc-save-bar.pc-save-bar--saving .pc-save-bar__dot { background: #0b8073; }
      @media (max-width: 1024px) {
        .pc-sidebar { position: static; }
      }
      @media (max-width: 640px) {
        #main-content.section { padding-top: 1rem; }
        .pc-header-inner { flex-direction: column; }
        .pc-header-actions, .pc-header-actions .cta { width: 100%; }
        .pc-header-actions .cta { justify-content: center; }
        .pc-step { padding: 1.15rem !important; }
        .photo-preview-img { height: 132px; }
        .color-picker-group { width: 100%; }
        .pc-save-bar {
          bottom: 10px !important;
          width: calc(100% - 20px) !important;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .color-preset.active::after { animation: none; }
      }
    `;
    document.head.appendChild(style);
  }

  function markDirty() {
    if (initialising || dirty) {
      return;
    }
    dirty = true;
    document.body.classList.add('pc-has-unsaved');
    $('pc-save-bar')?.classList.add('pc-save-bar--visible');
  }

  function markClean() {
    dirty = false;
    document.body.classList.remove('pc-has-unsaved');
    const saveBar = $('pc-save-bar');
    if (saveBar) {
      saveBar.classList.remove('pc-save-bar--visible', 'pc-save-bar--saving');
    }
  }

  // Reload, tab close and navigation away all bypass the in-page save/discard
  // bar, so unlike those this listener stays registered for the page's whole
  // lifetime and simply no-ops while clean, rather than being added/removed
  // around each dirty/clean transition.
  window.addEventListener('beforeunload', event => {
    if (!dirty) {
      return;
    }
    event.preventDefault();
    event.returnValue = '';
  });

  function setSaving(isSaving) {
    const ids = [
      'sup-save-btn',
      'pc-save-bar-save',
      'pc-save-bar-discard',
      'select-stock-photo-btn',
    ];
    ids.forEach(id => {
      const el = $(id);
      if (el) {
        el.disabled = isSaving;
      }
    });
    $('pc-save-bar')?.classList.toggle('pc-save-bar--saving', isSaving);
  }

  function normaliseSocialUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) {
      return { value: '', error: null };
    }
    const withProtocol = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      const url = new URL(withProtocol);
      if (!['http:', 'https:'].includes(url.protocol)) {
        return { value: '', error: 'Please enter a full website URL.' };
      }
      if (!url.hostname.includes('.')) {
        return { value: '', error: 'Please enter a valid profile URL.' };
      }
      return { value: url.toString(), error: null };
    } catch (_) {
      return { value: '', error: 'Please enter a valid profile URL.' };
    }
  }

  function setInputValue(input, value) {
    if (!input) {
      return;
    }
    input.value = value || '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function currentThemeSupplier() {
    return {
      themeMode: theme.mode,
      heroPreset: theme.heroPreset,
      themeColor: theme.themeColor,
      category: editingCategory,
    };
  }

  /** What the banner shows when no image is uploaded, resolved as the public profile does. */
  function themeBannerBackground() {
    const supplier = currentThemeSupplier();
    const hero = sharedTheme.resolveHeroVisual(supplier);
    if (hero.kind === 'preset') {
      return sharedTheme.HERO_PRESET_GRADIENTS[hero.heroPreset];
    }
    if (hero.kind === 'category') {
      return sharedTheme.CATEGORY_HERO_GRADIENTS[hero.categoryFamily];
    }
    const { accent } = sharedTheme.resolveSupplierTheme(supplier);
    return `linear-gradient(135deg, ${accent}, ${accent}cc)`;
  }

  function automaticThemeNote() {
    const { family } = sharedTheme.resolveCategoryTheme(editingCategory);
    return family === 'default'
      ? 'Event-Flow.co.uk teal is used, because your category has no colour of its own.'
      : `Your ${editingCategory} category colour is applied to your profile automatically.`;
  }

  /** Paints every theme control and preview from the theme being edited. */
  function paintTheme() {
    const { accent } = sharedTheme.resolveSupplierTheme(currentThemeSupplier());

    document.querySelectorAll('input[name="themeMode"]').forEach(radio => {
      radio.checked = radio.value === theme.mode;
    });
    sharedTheme.VALID_THEME_MODES.forEach(mode => {
      const panel = $(`pc-theme-panel-${mode}`);
      if (panel) {
        panel.hidden = mode !== theme.mode;
      }
    });
    const autoNote = $('pc-theme-auto-note');
    if (autoNote) {
      autoNote.textContent = automaticThemeNote();
    }

    const colorPicker = $('sup-theme-color');
    const colorHex = $('sup-theme-color-hex');
    if (colorPicker) {
      colorPicker.value = theme.themeColor;
    }
    if (colorHex) {
      colorHex.value = theme.themeColor;
    }
    document.querySelectorAll('.color-preset').forEach(preset => {
      preset.classList.toggle(
        'active',
        theme.mode === 'custom' &&
          String(preset.dataset.color || '').toLowerCase() === theme.themeColor.toLowerCase()
      );
    });
    document.querySelectorAll('.pc-theme-preset').forEach(button => {
      const selected = theme.mode === 'preset' && button.dataset.preset === theme.heroPreset;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });

    // The public profile paints buttons and tags with shades mixed from the accent
    // (supplier-profile-theme.css), not the accent itself. Use the same shared palette so
    // the preview shows the colours the profile will actually have.
    const palette = sharedTheme.createAccentPalette(accent);
    const previewHeader = $('color-preview-header');
    const previewButton = $('color-preview-button');
    if (previewHeader) {
      previewHeader.style.background = themeBannerBackground();
    }
    if (previewButton) {
      previewButton.style.background = `linear-gradient(145deg, ${palette.strong}, ${palette.hover})`;
      previewButton.style.color = '#ffffff';
      previewButton.style.boxShadow = `0 7px 24px ${palette.shadow}`;
    }
    const previewBanner = $('preview-banner');
    if (previewBanner && !previewBanner.querySelector('img')) {
      previewBanner.style.background = themeBannerBackground();
    }
    document.querySelectorAll('.pc-preview-tag').forEach(tag => {
      tag.style.background = palette.soft;
      tag.style.color = palette.strong;
      tag.style.border = `1px solid ${palette.border}`;
    });
  }

  function themeChanged() {
    themeSelectionChanged = true;
    markDirty();
    updateLivePreview();
  }

  function setThemeMode(mode) {
    if (!sharedTheme.VALID_THEME_MODES.includes(mode) || mode === theme.mode) {
      paintTheme();
      return;
    }
    const accentBefore = sharedTheme.resolveSupplierTheme(currentThemeSupplier()).accent;
    theme.mode = mode;
    if (mode === 'preset' && !theme.heroPreset) {
      theme.heroPreset = sharedTheme.HERO_PRESETS[0].id;
    }
    if (mode === 'custom' && !customColorChosen) {
      // Start from the colour the profile shows now rather than jumping to teal.
      theme.themeColor = accentBefore;
    }
    themeChanged();
  }

  function chooseCustomColor(color) {
    if (!HEX_RE.test(color)) {
      return;
    }
    theme.mode = 'custom';
    theme.themeColor = color;
    customColorChosen = true;
    themeChanged();
  }

  function chooseHeroPreset(id) {
    const heroPreset = sharedTheme.normaliseHeroPreset(id);
    if (!heroPreset) {
      return;
    }
    theme.mode = 'preset';
    theme.heroPreset = heroPreset;
    themeChanged();
  }

  /** Shows a supplier's saved theme, resolved the way the public profile resolves it. */
  function loadTheme(supplier) {
    const stored = sharedTheme.normaliseStoredSupplierTheme(supplier);
    editingCategory = supplier.category || '';
    theme.mode = stored.themeMode;
    theme.heroPreset = stored.heroPreset;
    theme.themeColor = stored.themeColor || DEFAULT_COLOR;
    customColorChosen = Boolean(stored.themeColor);
    themeSelectionChanged = false;
    paintTheme();
  }

  function themePayload() {
    if (theme.mode === 'automatic') {
      return { themeMode: 'automatic' };
    }
    if (theme.mode === 'preset') {
      return { themeMode: 'preset', heroPreset: theme.heroPreset };
    }
    return { themeMode: 'custom', themeColor: theme.themeColor };
  }

  function clearChildren(el) {
    if (!el) {
      return;
    }
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  /**
   * Guard before assigning a banner value to an <img src>. bannerUrl can be
   * a relative /api/photos/... or /uploads/... path, an absolute http(s)
   * URL (stock photo), or a local data: URL held during upload — but never
   * anything else. In particular a data:image/svg+xml value can embed a
   * <script> tag that executes in some rendering contexts, so only bitmap
   * MIME types are allowed through the data: branch.
   * @param {string} url - Candidate image source.
   * @returns {boolean} Whether it is safe to assign to an <img>'s src.
   */
  function isSafeImageSrc(url) {
    if (typeof url !== 'string' || !url) {
      return false;
    }
    if (/^data:/i.test(url)) {
      return /^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/]+=*$/i.test(url);
    }
    try {
      const parsed = new URL(url, window.location.origin);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function renderBannerPreview(imageUrl) {
    const bannerPreview = $('sup-banner-preview');
    if (!bannerPreview) {
      return;
    }
    while (bannerPreview.firstChild) {
      bannerPreview.removeChild(bannerPreview.firstChild);
    }
    const isSafe = isSafeImageSrc(imageUrl);
    $('sup-banner-drop')?.classList.toggle('has-image', isSafe);
    if (!isSafe) {
      return;
    }

    const container = document.createElement('div');
    container.className = 'photo-preview-item photo-preview-item-inner';

    const imgElement = document.createElement('img');
    imgElement.alt = 'Selected banner';
    imgElement.className = 'photo-preview-img';
    imgElement.src = imageUrl;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'photo-preview-remove';
    removeBtn.setAttribute('aria-label', 'Remove banner image');
    removeBtn.textContent = '\u2715';
    removeBtn.addEventListener('click', () => {
      const bannerInput = document.getElementById('sup-banner');
      setInputValue(bannerInput, '');
      updateBannerPreview('');
      markDirty();
    });

    container.appendChild(imgElement);
    container.appendChild(removeBtn);
    bannerPreview.appendChild(container);
  }

  function updatePreviewBanner(imageUrl) {
    const pBanner = $('preview-banner');
    if (!pBanner) {
      return;
    }
    clearChildren(pBanner);
    if (isSafeImageSrc(imageUrl)) {
      pBanner.style.background = 'none';
      const pImg = document.createElement('img');
      pImg.src = imageUrl;
      pImg.alt = '';
      pBanner.appendChild(pImg);
    } else {
      pBanner.style.background = themeBannerBackground();
    }
  }

  function updateBannerPreview(imageUrl) {
    renderBannerPreview(imageUrl);
    updatePreviewBanner(imageUrl);
    updateCompletion();
  }

  function validatePexelsImageUrl(url) {
    try {
      const urlObj = new URL(url);
      const allowedDomains = window.PEXELS_ALLOWED_DOMAINS || [
        'images.pexels.com',
        'www.pexels.com',
      ];
      return allowedDomains.includes(urlObj.hostname);
    } catch (_) {
      return false;
    }
  }

  function readHighlights() {
    return [1, 2, 3, 4, 5]
      .map(i => $(`sup-highlight-${i}`)?.value?.trim() || '')
      .filter(Boolean)
      .slice(0, 5);
  }

  function readFeaturedServices() {
    return String($('sup-featured-services')?.value || '')
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean)
      .slice(0, 10);
  }

  function readSocialLinks() {
    const socialLinks = {};
    for (const platform of SOCIAL_PLATFORMS) {
      const input = $(`sup-social-${platform}`);
      if (!input || !input.value.trim()) {
        continue;
      }
      const result = normaliseSocialUrl(input.value);
      if (result.error) {
        throw new Error(`${SOCIAL_LABELS[platform]}: ${result.error}`);
      }
      input.value = result.value;
      socialLinks[platform] = result.value;
    }
    return socialLinks;
  }

  function buildSavePayload() {
    const bannerInput = document.getElementById('sup-banner');
    const payload = {
      bannerUrl: bannerInput?.value?.trim() || '',
      tagline: $('sup-tagline')?.value?.trim() || '',
      highlights: readHighlights(),
      featuredServices: readFeaturedServices(),
      socialLinks: readSocialLinks(),
    };
    if (themeSelectionChanged) {
      Object.assign(payload, themePayload());
    }
    return payload;
  }

  function renderPlaceholder(container, message) {
    if (!container) {
      return;
    }
    const placeholder = document.createElement('p');
    placeholder.className = 'pc-preview-placeholder';
    placeholder.textContent = message;
    container.appendChild(placeholder);
  }

  function updateLivePreview() {
    const tagline = $('sup-tagline')?.value || '';
    const pTagline = $('preview-tagline');
    if (pTagline) {
      pTagline.textContent = tagline;
    }

    const pHl = $('preview-highlights');
    if (pHl) {
      clearChildren(pHl);
      const highlights = readHighlights();
      highlights.forEach(value => {
        const el = document.createElement('div');
        el.className = 'pc-preview-highlight';
        el.textContent = value;
        pHl.appendChild(el);
      });
      if (highlights.length === 0) {
        renderPlaceholder(pHl, 'Add two strong highlights to show buyers why they should enquire.');
      }
    }

    const services = readFeaturedServices().slice(0, 5);
    const pSvc = $('preview-services');
    if (pSvc) {
      clearChildren(pSvc);
      services.forEach(service => {
        const tag = document.createElement('span');
        tag.className = 'pc-preview-tag';
        tag.textContent = service;
        pSvc.appendChild(tag);
      });
    }
    paintTheme();

    const activeSocial = SOCIAL_PLATFORMS.filter(platform =>
      $(`sup-social-${platform}`)?.value?.trim()
    );
    const pSocialRow = $('preview-social-row');
    const pSocialDots = $('preview-social-dots');
    if (pSocialRow && pSocialDots) {
      pSocialRow.style.display = activeSocial.length > 0 ? 'flex' : 'none';
      clearChildren(pSocialDots);
      activeSocial.forEach(platform => {
        const dot = document.createElement('span');
        dot.className = 'pc-preview-social-dot';
        // SOCIAL_ICONS are static constants with no user data, so innerHTML is safe.
        dot.innerHTML = SOCIAL_ICONS[platform];
        dot.title = SOCIAL_LABELS[platform];
        pSocialDots.appendChild(dot);
      });
    }

    updateCompletion();
  }

  function updateCompletion() {
    const checks = {
      banner: !!$('sup-banner')?.value,
      tagline: !!$('sup-tagline')?.value?.trim(),
      highlights: readHighlights().length >= 2,
      services: readFeaturedServices().length > 0,
      social: SOCIAL_PLATFORMS.some(platform => $(`sup-social-${platform}`)?.value?.trim()),
    };
    const done = Object.values(checks).filter(Boolean).length;
    const total = Object.keys(checks).length;
    const pct = Math.round((done / total) * 100);
    const fill = $('pc-progress-fill');
    const label = $('pc-pct-label');
    if (fill) {
      fill.style.width = `${pct}%`;
    }
    if (label) {
      label.textContent = `${pct}%`;
    }
    document.querySelectorAll('.pc-tip[data-tip]').forEach(el => {
      el.classList.toggle('pc-tip--done', !!checks[el.dataset.tip]);
    });
  }

  function populateForm(supplier) {
    if (!supplier) {
      return;
    }
    initialising = true;

    const supId = $('sup-id');
    if (supId) {
      supId.value = supplier.id || '';
    }
    const bannerInput = $('sup-banner');
    if (bannerInput) {
      bannerInput.value = supplier.bannerUrl || '';
    }
    updateBannerPreview(supplier.bannerUrl || '');

    const tagline = $('sup-tagline');
    if (tagline) {
      tagline.value = supplier.tagline || '';
      updateTaglineCount();
    }
    loadTheme(supplier);

    for (let i = 1; i <= 5; i++) {
      const input = $(`sup-highlight-${i}`);
      if (input) {
        input.value =
          supplier.highlights && supplier.highlights[i - 1] ? supplier.highlights[i - 1] : '';
      }
    }
    const featured = $('sup-featured-services');
    if (featured) {
      featured.value = (supplier.featuredServices || []).join('\n');
    }
    SOCIAL_PLATFORMS.forEach(platform => {
      const input = $(`sup-social-${platform}`);
      if (input) {
        input.value = (supplier.socialLinks && supplier.socialLinks[platform]) || '';
      }
    });

    const previewName = $('preview-name');
    if (previewName) {
      previewName.textContent = supplier.name || 'Your Business Name';
    }
    const previewBtn = $('sup-preview');
    if (previewBtn && supplier.id) {
      previewBtn.style.display = 'inline-flex';
    }

    updateLivePreview();
    markClean();
    initialising = false;
  }

  async function loadSuppliers() {
    const container = $('profile-selector-container');
    try {
      const data = await api('/api/me/suppliers');
      suppliers = data.items || [];
      const selectorSection = $('pc-selector-section');
      if (!container) {
        return;
      }

      if (suppliers.length === 0) {
        container.innerHTML = `
          <p class="small" style="color:#667085;margin:0;">
            You do not have any supplier profiles yet.
            <a href="/dashboard/supplier" style="color:#0b8073;font-weight:600;">Create one on your dashboard</a>.
          </p>
        `;
        return;
      }

      if (suppliers.length === 1) {
        container.innerHTML = `<p class="small" style="color:#667085;margin:0;">Editing: <strong>${escapeHtml(suppliers[0].name)}</strong></p>`;
        if (selectorSection) {
          selectorSection.style.display = 'none';
        }
        currentEditingSupplierId = suppliers[0].id;
        populateForm(suppliers[0]);
        return;
      }

      if (selectorSection) {
        selectorSection.style.display = '';
      }
      container.innerHTML = `
        <label for="profile-select" style="font-size:.85rem;font-weight:600;color:#374151;margin-bottom:.375rem;display:block;">Choose a profile to customise:</label>
        <select id="profile-select">
          ${suppliers.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('')}
        </select>
      `;
      const select = $('profile-select');
      currentEditingSupplierId = suppliers[0].id;
      populateForm(suppliers[0]);
      select?.addEventListener('change', function () {
        const selectedSupplier = suppliers.find(s => s.id === this.value);
        if (selectedSupplier) {
          currentEditingSupplierId = selectedSupplier.id;
          populateForm(selectedSupplier);
        }
      });
    } catch (error) {
      console.error('Failed to load suppliers:', error);
      if (container) {
        container.innerHTML =
          '<p class="small" style="color:#dc2626;margin:0;">Failed to load profiles. Please refresh the page and try again.</p>';
      }
    }
  }

  function updateCachedSupplier(payload, response) {
    const responseSupplier = response && response.supplier ? response.supplier : null;
    const index = suppliers.findIndex(supplier => supplier.id === currentEditingSupplierId);
    if (index === -1) {
      return;
    }
    suppliers[index] = {
      ...suppliers[index],
      ...payload,
      ...(responseSupplier || {}),
      updatedAt: new Date().toISOString(),
    };
  }

  async function handleFormSubmit(e) {
    e.preventDefault();
    if (typeof e.stopImmediatePropagation === 'function') {
      e.stopImmediatePropagation();
    }

    if (!currentEditingSupplierId) {
      notify('error', 'Please select a supplier profile first.');
      return;
    }

    let payload;
    try {
      payload = buildSavePayload();
    } catch (error) {
      notify('error', error.message);
      return;
    }

    try {
      setSaving(true);
      setStatus('Saving changes...', 'muted');
      const csrfToken = await ensureCsrfToken();
      const response = await api(
        `/api/me/suppliers/${encodeURIComponent(currentEditingSupplierId)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken,
          },
          body: JSON.stringify(payload),
        }
      );
      updateCachedSupplier(payload, response);
      populateForm(suppliers.find(supplier => supplier.id === currentEditingSupplierId));
      markClean();
      notify('success', 'Profile changes saved successfully.');
      setStatus('✓ Saved successfully', 'success');
      setTimeout(() => setStatus('', 'muted'), 3500);
    } catch (error) {
      console.error('Error saving customization:', error);
      notify('error', error.message || 'Please try again.');
      setStatus(`Error: ${error.message || 'Please try again'}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  function handlePreview() {
    if (!currentEditingSupplierId) {
      notify('warning', 'Please select a profile first.');
      return;
    }
    const supplier = suppliers.find(item => item.id === currentEditingSupplierId);
    if (!supplier?.publicProfilePath) {
      notify('warning', 'A public profile link is not available yet.');
      return;
    }
    window.open(`${supplier.publicProfilePath}?preview=true`, '_blank');
  }

  function updateTaglineCount() {
    const taglineInput = $('sup-tagline');
    const taglineCount = $('tagline-count');
    if (!taglineInput || !taglineCount) {
      return;
    }
    const len = taglineInput.value.length;
    const max = Number(taglineInput.maxLength) || 100;
    taglineCount.textContent = `${len} / ${max}`;
    taglineCount.className = `pc-char-count${
      len > max ? ' pc-char-count--over' : len > max * 0.85 ? ' pc-char-count--warn' : ''
    }`;
  }

  function setupColourControls() {
    const colorPicker = $('sup-theme-color');
    const colorHex = $('sup-theme-color-hex');
    const resetBtn = $('reset-theme-color');
    const presets = document.querySelectorAll('.color-preset');
    const presetList = $('pc-theme-presets');

    document.querySelectorAll('input[name="themeMode"]').forEach(radio => {
      radio.addEventListener('change', () => {
        if (radio.checked) {
          setThemeMode(radio.value);
        }
      });
    });

    if (presetList) {
      sharedTheme.HERO_PRESETS.forEach(preset => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'pc-theme-preset';
        button.dataset.preset = preset.id;
        button.setAttribute('aria-pressed', 'false');
        const swatch = document.createElement('span');
        swatch.className = 'pc-theme-preset-swatch';
        swatch.style.background = preset.gradient;
        swatch.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.className = 'pc-theme-preset-label';
        label.textContent = preset.label;
        button.append(swatch, label);
        button.addEventListener('click', event => {
          event.preventDefault();
          chooseHeroPreset(preset.id);
        });
        presetList.appendChild(button);
      });
    }

    colorPicker?.addEventListener('input', function () {
      chooseCustomColor(this.value);
    });
    colorHex?.addEventListener('input', function () {
      chooseCustomColor(this.value.trim());
    });
    resetBtn?.addEventListener('click', event => {
      event.preventDefault();
      chooseCustomColor(DEFAULT_COLOR);
    });
    presets.forEach(preset => {
      preset?.addEventListener('click', function (event) {
        event.preventDefault();
        chooseCustomColor(this.dataset.color || DEFAULT_COLOR);
      });
    });
  }

  function setupDirtyAndPreview() {
    const form = $('customization-form');
    if (!form) {
      return;
    }
    form.addEventListener('submit', handleFormSubmit, true);
    // The theme controls repaint the whole form from the theme state, so they mark
    // themselves dirty through themeChanged() instead; a generic repaint on their
    // own input event would reset them before their handler reads the new value.
    form.querySelectorAll(`input:not(${THEME_CONTROL_SELECTOR}), textarea`).forEach(el => {
      el.addEventListener('input', () => {
        updateTaglineCount();
        updateLivePreview();
        markDirty();
      });
      el.addEventListener('change', () => {
        updateLivePreview();
        markDirty();
      });
    });

    const saveBarSave = $('pc-save-bar-save');
    const saveBarDiscard = $('pc-save-bar-discard');
    saveBarSave?.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    saveBarDiscard?.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const supplier = suppliers.find(item => item.id === currentEditingSupplierId);
      if (supplier) {
        populateForm(supplier);
      }
      markClean();
    });
  }

  // A banner is exactly one image, unlike the gallery drop zone that
  // efSetupPhotoDropZone was built for (it accepts multiple files and can
  // leave duplicate previews). Reusing it here previously meant a "saved"
  // banner was only ever a base64 data URL sitting in the hidden input:
  // the general supplier PATCH route truncates bannerUrl to 500 characters
  // and the public serializer strips data-image URLs, so the editor could
  // show success while the banner never actually persisted or rendered
  // publicly. This dedicated uploader posts straight to the banner route,
  // which stores a real, stable /api/photos/... URL.
  const BANNER_ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const BANNER_MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read the selected file.'));
      reader.readAsDataURL(file);
    });
  }

  async function uploadBannerFile(file) {
    if (!currentEditingSupplierId) {
      notify('error', 'Please select a supplier profile first.');
      return;
    }
    if (!file.type || !BANNER_ALLOWED_TYPES.has(file.type)) {
      notify(
        'error',
        `"${file.name}" is not a supported image type. Please use JPEG, PNG or WebP.`
      );
      return;
    }
    if (file.size > BANNER_MAX_FILE_SIZE_BYTES) {
      notify('error', `"${file.name}" is too large. Maximum allowed size is 5 MB.`);
      return;
    }

    const dataUrl = await readFileAsDataUrl(file).catch(error => {
      notify('error', error.message || 'Failed to read the selected file.');
      return null;
    });
    if (!dataUrl) {
      return;
    }

    // Optimistic local preview while the upload is in flight.
    updateBannerPreview(dataUrl);
    setStatus('Uploading banner...', 'muted');

    const bannerInput = document.getElementById('sup-banner');
    const previouslyPersistedUrl = bannerInput?.value || '';

    try {
      const csrfToken = await ensureCsrfToken();
      const response = await api(
        `/api/me/suppliers/${encodeURIComponent(currentEditingSupplierId)}/banner`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken,
          },
          body: JSON.stringify({ image: dataUrl }),
        }
      );

      const url = response?.url || response?.supplier?.bannerUrl;
      if (!url) {
        throw new Error('Upload did not return a usable image URL');
      }

      setInputValue(bannerInput, url);
      updateBannerPreview(url);
      markDirty();

      const index = suppliers.findIndex(supplier => supplier.id === currentEditingSupplierId);
      if (index !== -1) {
        suppliers[index] = {
          ...suppliers[index],
          bannerUrl: url,
          updatedAt: response?.supplier?.updatedAt || new Date().toISOString(),
        };
      }

      notify('success', 'Banner uploaded successfully.');
      setStatus('', 'muted');
    } catch (error) {
      console.error('Error uploading banner:', error);
      notify('error', error.message || 'Failed to upload banner. Please try again.');
      // The upload failed — revert the optimistic preview to whatever is
      // actually persisted rather than leaving a banner shown that isn't real.
      updateBannerPreview(previouslyPersistedUrl);
      setStatus('', 'muted');
    }
  }

  function setupBannerUpload() {
    const dropZone = $('sup-banner-drop');
    if (!dropZone) {
      return;
    }

    dropZone.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        dropZone.click();
      }
    });

    function stop(e) {
      e.preventDefault();
      e.stopPropagation();
    }

    ['dragenter', 'dragover'].forEach(evt => {
      dropZone.addEventListener(evt, e => {
        stop(e);
        dropZone.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach(evt => {
      dropZone.addEventListener(evt, e => {
        stop(e);
        dropZone.classList.remove('dragover');
      });
    });
    dropZone.addEventListener('drop', e => {
      stop(e);
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        uploadBannerFile(file);
      }
    });

    dropZone.addEventListener('click', () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = Array.from(BANNER_ALLOWED_TYPES).join(',');
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        if (file) {
          uploadBannerFile(file);
        }
      });
      input.click();
    });
  }

  function setupPexelsSelector() {
    const stockPhotoBtn = $('select-stock-photo-btn');
    if (!stockPhotoBtn) {
      return;
    }
    if (typeof window.PexelsSelector === 'undefined') {
      stockPhotoBtn.addEventListener('click', () => {
        notify(
          'error',
          'Stock photos are not available at the moment. Please upload a banner image instead.'
        );
      });
      return;
    }

    const selector = new window.PexelsSelector();
    stockPhotoBtn.addEventListener('click', () => {
      selector.open(selectedImageUrl => {
        if (!validatePexelsImageUrl(selectedImageUrl)) {
          notify('error', 'Invalid image URL. Please try selecting another photo.');
          return;
        }
        updateBannerPreview(selectedImageUrl);
        const bannerInput = document.getElementById('sup-banner');
        if (bannerInput) {
          bannerInput.value = selectedImageUrl;
          bannerInput.dispatchEvent(new Event('input', { bubbles: true }));
          bannerInput.dispatchEvent(new Event('change', { bubbles: true }));
        }
        markDirty();
        notify('success', 'Stock photo selected successfully!');
      });
    });
  }

  async function verifySupplierAccess() {
    const response = await fetch('/api/v1/auth/me', { credentials: 'include' });
    if (!response.ok) {
      window.location.href = `/auth?redirect=${encodeURIComponent(window.location.pathname)}`;
      return false;
    }
    const data = await response.json();
    if (data.user && data.user.role !== 'supplier') {
      window.location.href = '/dashboard/customer';
      return false;
    }
    return true;
  }

  async function init() {
    injectPolishStyles();
    try {
      const allowed = await verifySupplierAccess();
      if (!allowed) {
        return;
      }
    } catch (error) {
      console.error('Auth check failed:', error);
      window.location.href = '/auth';
      return;
    }

    setupColourControls();
    setupDirtyAndPreview();
    setupBannerUpload();
    setupPexelsSelector();
    $('sup-preview')?.addEventListener('click', handlePreview);

    await loadSuppliers();
    updateTaglineCount();
    updateLivePreview();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
