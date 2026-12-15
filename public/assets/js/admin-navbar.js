/**
 * Admin Navbar JavaScript
 * Handles navigation functionality, mobile menu, and database status.
 *
 * Dynamic rendering:
 *   If a page includes `<div id="adminNavbarMount"></div>`, this script
 *   renders the complete navbar into that element from the NAV_ITEMS registry.
 *   Pages that already have the full hardcoded <nav> markup continue to work
 *   without any change (backward compatible).
 *
 *   To migrate a page:
 *     1. Replace the entire <nav class="admin-top-navbar">…</nav> block with
 *        <div id="adminNavbarMount"></div>
 *     2. Remove any skip-link adjustments — the script keeps the skip link.
 */

'use strict';
(function () {

  // ── Line icons for the Quick Nav (one consistent style instead of emoji) ──
  const NAV_ICON_PATHS = {
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
    analytics: '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/>',
    settings: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    suppliers: '<path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/><path d="M9 9v.01M9 13v.01M9 17v.01"/>',
    packages: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    marketplace: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
    events: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    media: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
    moderation: '<path d="M20 13c0 5-3.5 7.5-7.7 8.9a1 1 0 0 1-.6 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
    enquiries: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    community: '<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z"/>',
    messages: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    locations: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    seo: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    partners: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/>',
    audit: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6M9 16h6"/>',
    exports: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
    emails: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
    homepage: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
    content: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    debug: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    catalogue: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
    tools: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z"/>',
  };

  function navIcon(name) {
    const paths = NAV_ICON_PATHS[name] || NAV_ICON_PATHS.dashboard;
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false">${paths}</svg>`;
  }

  // ── Nav items registry (browser copy of config/adminRegistry.js getNavItems) ──
  // Update config/adminRegistry.js first; then mirror inNav=true entries here.
  // `group` maps to category; `desc` is shown in the Quick Nav tile.
  const NAV_ITEMS = [
    {
      href: '/admin',
      icon: 'dashboard',
      label: 'Dashboard',
      group: 'core',
      desc: 'Overview & platform metrics',
    },
    {
      href: '/admin-analytics',
      icon: 'analytics',
      label: 'Analytics & Payments',
      group: 'core',
      desc: 'Visitors, revenue, growth, platform analytics and payment records',
    },
    {
      href: '/admin-settings',
      icon: 'settings',
      label: 'Settings',
      group: 'core',
      desc: 'Admin preferences & configuration',
    },
    {
      href: '/admin-users',
      icon: 'users',
      label: 'Users',
      group: 'users',
      desc: 'User accounts & management',
    },
    {
      href: '/admin-suppliers',
      icon: 'suppliers',
      label: 'Suppliers',
      group: 'users',
      desc: 'Supplier approvals & profiles',
      badgeId: 'navBadgeSuppliers',
    },
    {
      href: '/admin-packages',
      icon: 'packages',
      label: 'Packages',
      group: 'catalogue',
      desc: 'Package approvals & listings',
      badgeId: 'navBadgePackages',
    },
    {
      href: '/admin-marketplace',
      icon: 'marketplace',
      label: 'Marketplace',
      group: 'catalogue',
      desc: 'Marketplace management',
    },
    {
      href: '/admin-public-calendar',
      icon: 'events',
      label: 'Events',
      group: 'catalogue',
      desc: 'Shared calendar events & publishing requests',
      badgeId: 'navBadgePublicCalendar',
    },
    {
      href: '/admin-media',
      icon: 'media',
      label: 'Media',
      group: 'catalogue',
      desc: 'Media asset management',
    },
    {
      href: '/admin-moderation',
      icon: 'moderation',
      label: 'Moderation',
      group: 'moderation',
      desc: 'Reviews, supplier photos and content reports waiting for a decision',
      badgeId: 'navBadgeModeration',
    },
    {
      href: '/admin-tickets',
      icon: 'enquiries',
      label: 'Enquiries',
      group: 'moderation',
      desc: 'Support tickets, contact-form enquiries and enquiries from VEXI and Chlo',
      badgeId: 'openTicketsBadge',
    },
    {
      href: '/admin-community',
      icon: 'community',
      label: 'Community',
      group: 'moderation',
      desc: 'Community moderation, reports, categories and health',
    },
    {
      href: '/admin-messenger',
      icon: 'messages',
      label: 'Messages',
      group: 'moderation',
      desc: 'Conversation moderation',
    },
    {
      href: '/admin-locations',
      icon: 'locations',
      label: 'Locations',
      group: 'content',
      desc: 'UK city pages: publication, indexing and editorial review',
      badgeId: 'navBadgeLocations',
    },
    {
      href: '/admin-seo',
      icon: 'seo',
      label: 'SEO Insights',
      group: 'content',
      desc: 'Search Console performance, keyword gaps and rewrite opportunities',
    },
    {
      href: '/admin-partners',
      icon: 'partners',
      label: 'Partners',
      group: 'operations',
      desc: 'Partner accounts, cashout requests & campaign report',
    },
    {
      href: '/admin-audit',
      icon: 'audit',
      label: 'Audit',
      group: 'operations',
      desc: 'Admin activity log',
    },
    {
      href: '/admin-exports',
      icon: 'exports',
      label: 'Exports',
      group: 'operations',
      desc: 'Data export & downloads',
    },
    {
      href: '/admin-emails',
      icon: 'emails',
      label: 'Email Centre',
      group: 'operations',
      desc: 'Sent email logs, campaigns, template previews, review requests and delivery health',
    },
    {
      href: '/admin-homepage',
      icon: 'homepage',
      label: 'Homepage',
      group: 'content',
      desc: 'Homepage content & imagery',
    },
    {
      href: '/admin-content',
      icon: 'content',
      label: 'Content',
      group: 'content',
      desc: 'Page content editor',
    },
    {
      href: '/admin-search',
      icon: 'search',
      label: 'Search',
      group: 'tools',
      desc: 'Search index & configuration',
    },
    {
      href: '/admin-debug',
      icon: 'debug',
      label: 'Debug',
      group: 'tools',
      desc: 'System diagnostics & checks',
    },
  ];

  // ── Quick Nav group definitions (display order for the panel) ─────────────
  const NAV_GROUPS = [
    { id: 'core', label: 'Core', icon: 'dashboard' },
    { id: 'users', label: 'People', icon: 'users' },
    { id: 'catalogue', label: 'Catalogue', icon: 'catalogue' },
    { id: 'moderation', label: 'Moderation', icon: 'moderation' },
    { id: 'operations', label: 'Operations', icon: 'settings' },
    { id: 'content', label: 'Content', icon: 'content' },
    { id: 'tools', label: 'Tools', icon: 'tools' },
  ];

  // ── Notification bell state — declared here so init() can safely call
  // initNotifBell() synchronously when the script runs after DOMContentLoaded.
  // If these were declared after the init call site, a `let` temporal dead zone
  // (TDZ) ReferenceError would abort init() and leave all buttons broken.
  let notifPanelOpen = false;
  let notifPollInterval = null;

  // Initialize when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  function init() {
    renderNavMount();
    initMobileMenu();
    initUserDropdown();
    initDatabaseStatus();
    highlightActivePage();
    initBadgeCounts();
    // Guard: if notification bell init fails for any reason it must not
    // stop the Refresh button, All Sections, or User dropdown from working.
    try {
      initNotifBell();
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('[AdminNavbar] initNotifBell failed (non-fatal):', e.message);
    }
    updateNavbarUser();
    initRefreshButton();
    initLogoutButton();
    initQuickNav();
  }

  // ── Dynamic navbar rendering ───────────────────────────────────────────────

  /**
   * Renders the full admin navbar into #adminNavbarMount when that element
   * exists.  Pages that already contain the hardcoded <nav> are left untouched.
   */
  function renderNavMount() {
    const mount = document.getElementById('adminNavbarMount');
    if (!mount) {
      return;
    }

    mount.innerHTML = buildNavbarHTML();
  }

  function buildNavbarHTML() {
    return [
      '<nav class="admin-top-navbar" aria-label="Admin navigation">',
      '  <div class="admin-navbar-content">',
      '    <!-- Brand -->',
      '    <div class="admin-navbar-brand">',
      '      <a href="/admin" class="admin-navbar-logo">Event-Flow.co.uk</a>',
      '      <span class="admin-navbar-title">Admin Dashboard</span>',
      '    </div>',
      '    <!-- Quick Nav Burger Button -->',
      '    <button class="ef-cta admin-qnav-btn" id="adminQuickNavBtn"',
      '            aria-label="Open quick navigation"',
      '            aria-expanded="false"',
      '            aria-controls="adminQuickNav"',
      '            title="Quick Navigation — all admin sections">',
      '      <svg class="admin-qnav-btn-icon" width="20" height="20" viewBox="0 0 20 20"',
      '           fill="none" stroke="currentColor" stroke-width="2"',
      '           stroke-linecap="round" aria-hidden="true">',
      '        <line x1="3" y1="5" x2="17" y2="5"/>',
      '        <line x1="3" y1="10" x2="13" y2="10"/>',
      '        <line x1="3" y1="15" x2="17" y2="15"/>',
      '      </svg>',
      '      <span class="admin-qnav-btn-label">All Sections</span>',
      '    </button>',
      '    <!-- Spacer -->',
      '    <div class="admin-navbar-spacer" aria-hidden="true"></div>',
      '    <!-- Right Actions -->',
      '    <div class="admin-navbar-actions">',
      '      <div class="db-status-badge db-loading" id="dbStatusBadge"',
      '           title="Database status"',
      '           aria-live="polite"',
      '           aria-label="Database status: Loading">',
      '        <span class="db-status-dot" aria-hidden="true"></span> Loading...',
      '      </div>',
      '      <!-- Admin Notification Bell -->',
      '      <div class="admin-notif-bell-wrap" id="adminNotifWrap">',
      '        <button type="button" class="ef-cta navbar-icon-btn admin-notif-bell" id="adminNotifBellBtn"',
      '                aria-label="Notifications" aria-haspopup="true" aria-expanded="false"',
      '                aria-controls="adminNotifPanel" title="Notifications">',
      '          <svg width="20" height="20" viewBox="0 0 24 24" fill="none"',
      '               stroke="currentColor" stroke-width="2" stroke-linecap="round"',
      '               stroke-linejoin="round" aria-hidden="true">',
      '            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>',
      '            <path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
      '          </svg>',
      '          <span class="admin-notif-badge" id="adminNotifBadge" hidden aria-label="unread notifications">0</span>',
      '        </button>',
      '        <div class="admin-notif-panel" id="adminNotifPanel" hidden',
      '             role="dialog" aria-label="Notifications panel">',
      '          <div class="admin-notif-panel-header">',
      '            <span class="admin-notif-panel-title">Notifications</span>',
      '            <button class="admin-notif-mark-all-btn" id="adminNotifMarkAllBtn" type="button">Mark all read</button>',
      '          </div>',
      '          <div class="admin-notif-panel-body" id="adminNotifPanelBody">',
      '            <div class="admin-notif-loading">Loading…</div>',
      '          </div>',
      '          <div class="admin-notif-panel-footer">',
      '            <a href="/admin-tickets" class="admin-notif-footer-link">View all tickets</a>',
      '          </div>',
      '        </div>',
      '      </div>',
      '      <button type="button" class="ef-cta navbar-icon-btn" id="navRefreshBtn"',
      '              title="Refresh data" aria-label="Refresh data">',
      '        <svg width="24" height="24" viewBox="0 0 24 24" fill="none"',
      '             stroke="currentColor" stroke-width="2" aria-hidden="true">',
      '          <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2"/>',
      '        </svg>',
      '      </button>',
      '      <div class="admin-user-dropdown">',
      '        <button class="ef-cta admin-user-btn" id="adminUserBtn"',
      '                aria-haspopup="true" aria-expanded="false"',
      '                aria-controls="adminDropdownMenu">',
      '          <div class="admin-user-avatar" aria-hidden="true">A</div>',
      '          <span>Admin</span>',
      '          <svg width="16" height="16" viewBox="0 0 24 24" fill="none"',
      '               stroke="currentColor" stroke-width="2" aria-hidden="true">',
      '            <polyline points="6 9 12 15 18 9"></polyline>',
      '          </svg>',
      '        </button>',
      '        <div class="admin-dropdown-menu" id="adminDropdownMenu"',
      '             role="menu" aria-labelledby="adminUserBtn">',
      '          <a href="/admin-settings" class="admin-dropdown-item" role="menuitem">',
      '            <svg width="18" height="18" viewBox="0 0 24 24" fill="none"',
      '                 stroke="currentColor" stroke-width="2" aria-hidden="true">',
      '              <circle cx="12" cy="12" r="3"></circle>',
      '              <path d="M12 1v6m0 6v6m4.22-13.22l-4.24 4.24m0 5.96l-4.24 4.24M23 12h-6m-6 0H1m18.78 4.22l-4.24-4.24m-5.96 0l-4.24 4.24"></path>',
      '            </svg>',
      '            Settings',
      '          </a>',
      '          <div class="admin-dropdown-divider" role="separator"></div>',
      '          <button class="ef-cta admin-dropdown-item" id="adminLogoutBtn" role="menuitem">',
      '            <svg width="18" height="18" viewBox="0 0 24 24" fill="none"',
      '                 stroke="currentColor" stroke-width="2" aria-hidden="true">',
      '              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>',
      '              <polyline points="16 17 21 12 16 7"></polyline>',
      '              <line x1="21" y1="12" x2="9" y2="12"></line>',
      '            </svg>',
      '            Sign Out',
      '          </button>',
      '        </div>',
      '      </div>',
      '    </div>',
      '  </div>',
      '</nav>',
      '<!-- Quick Nav Backdrop -->',
      '<div class="admin-qnav-backdrop" id="adminQnavBackdrop" aria-hidden="true"></div>',
      '<!-- Quick Nav Panel -->',
      buildQuickNavHTML(),
    ].join('\n');
  }

  function buildQuickNavHTML() {
    const groupsHtml = NAV_GROUPS.map(group => {
      const items = NAV_ITEMS.filter(item => {
        return item.group === group.id;
      });
      if (items.length === 0) {
        return '';
      }
      const tilesHtml = items.map(buildTileHTML).join('\n');
      return [
        `      <div class="admin-qnav-group" data-group="${group.id}">`,
        '        <h3 class="admin-qnav-group-label">',
        `          <span class="admin-qnav-group-icon" aria-hidden="true">${navIcon(group.icon)}</span>`,
        `          ${group.label}`,
        '        </h3>',
        '        <div class="admin-qnav-tiles">',
        tilesHtml,
        '        </div>',
        '      </div>',
      ].join('\n');
    })
      .filter(Boolean)
      .join('\n');

    return [
      '<div class="admin-qnav-panel" id="adminQuickNav"',
      '     role="dialog" aria-modal="true"',
      '     aria-label="Quick Navigation" aria-hidden="true" inert>',
      '  <div class="admin-qnav-inner">',
      '    <!-- Header -->',
      '    <div class="admin-qnav-header">',
      '      <div class="admin-qnav-header-left">',
      '        <svg class="admin-qnav-spark" width="24" height="24" viewBox="0 0 24 24"',
      '             fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">',
      '          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>',
      '        </svg>',
      '        <h2 class="admin-qnav-title">Quick Nav</h2>',
      '      </div>',
      '      <button class="ef-cta admin-qnav-close" id="adminQnavClose"',
      '              aria-label="Close quick navigation">',
      '        <svg width="20" height="20" viewBox="0 0 24 24" fill="none"',
      '             stroke="currentColor" stroke-width="2.5" aria-hidden="true">',
      '          <line x1="18" y1="6" x2="6" y2="18"></line>',
      '          <line x1="6" y1="6" x2="18" y2="18"></line>',
      '        </svg>',
      '      </button>',
      '    </div>',
      '    <!-- Search -->',
      '    <div class="admin-qnav-search-wrap">',
      '      <svg class="admin-qnav-search-icon" width="16" height="16" viewBox="0 0 24 24"',
      '           fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">',
      '        <circle cx="11" cy="11" r="8"></circle>',
      '        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>',
      '      </svg>',
      '      <input type="search" class="admin-qnav-search" id="adminQnavSearch"',
      '             placeholder="Filter sections\u2026"',
      '             aria-label="Filter navigation sections"',
      '             autocomplete="off">',
      '    </div>',
      '    <!-- Content -->',
      '    <div class="admin-qnav-content" id="adminQnavContent">',
      groupsHtml,
      '      <p class="admin-qnav-no-results" id="adminQnavNoResults" aria-live="polite" hidden>',
      '        No sections match your search.',
      '      </p>',
      '    </div>',
      '  </div>',
      '</div>',
    ].join('\n');
  }

  function buildTileHTML(item) {
    const badge = item.badgeId
      ? `<span class="admin-qnav-tile-badge" id="${item.badgeId}" hidden aria-label="${item.label} count"></span>`
      : '';
    const desc = item.desc ? `<span class="admin-qnav-tile-desc">${item.desc}</span>` : '';
    return [
      `          <a href="${item.href}" class="admin-qnav-tile"`,
      `             data-label="${item.label.toLowerCase()}">`,
      badge,
      `            <span class="admin-qnav-tile-icon" aria-hidden="true">${navIcon(item.icon)}</span>`,
      '            <span class="admin-qnav-tile-body">',
      `              <span class="admin-qnav-tile-label">${item.label}</span>`,
      desc,
      '            </span>',
      '          </a>',
    ].join('\n');
  }

  // ── Mobile hamburger menu toggle ───────────────────────────────────────────
  /**
   * Mobile hamburger menu toggle (backward-compatible — only acts when the
   * legacy hardcoded navbar elements are present in the page).
   */
  function initMobileMenu() {
    const hamburger = document.getElementById('adminHamburger');
    const nav = document.getElementById('adminNavbarNav');

    if (hamburger && nav) {
      hamburger.addEventListener('click', () => {
        const isExpanded = hamburger.classList.toggle('active');
        nav.classList.toggle('show');
        hamburger.setAttribute('aria-expanded', String(isExpanded));
      });

      // Close menu when clicking outside
      document.addEventListener('click', e => {
        if (
          !hamburger.contains(e.target) &&
          !nav.contains(e.target) &&
          nav.classList.contains('show')
        ) {
          hamburger.classList.remove('active');
          nav.classList.remove('show');
          hamburger.setAttribute('aria-expanded', 'false');
        }
      });

      // Close menu when pressing Escape
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && nav.classList.contains('show')) {
          hamburger.classList.remove('active');
          nav.classList.remove('show');
          hamburger.setAttribute('aria-expanded', 'false');
          hamburger.focus();
        }
      });

      // Close menu when clicking a link (on mobile)
      const navLinks = nav.querySelectorAll('.admin-nav-btn');
      navLinks.forEach(link => {
        link.addEventListener('click', () => {
          if (window.innerWidth <= 768) {
            hamburger.classList.remove('active');
            nav.classList.remove('show');
            hamburger.setAttribute('aria-expanded', 'false');
          }
        });
      });
    }
  }

  // ── Quick Nav panel ────────────────────────────────────────────────────────

  /**
   * Wire up the Quick Nav burger button, panel open/close, focus trap,
   * keyboard navigation, and tile search filter.
   */
  function initQuickNav() {
    const btn = document.getElementById('adminQuickNavBtn');
    const backdrop = document.getElementById('adminQnavBackdrop');
    const panel = document.getElementById('adminQuickNav');
    const closeBtn = document.getElementById('adminQnavClose');
    const searchInput = document.getElementById('adminQnavSearch');

    if (!btn || !panel) {
      return;
    }

    function openPanel() {
      panel.removeAttribute('aria-hidden');
      panel.inert = false;
      panel.classList.add('qnav-open');
      if (backdrop) {
        backdrop.classList.add('qnav-open');
      }
      btn.setAttribute('aria-expanded', 'true');
      document.body.classList.add('admin-qnav-body-lock');
      // Focus the search input after the slide-in starts
      setTimeout(() => {
        if (searchInput) {
          searchInput.focus();
        }
      }, 60);
    }

    function closePanel() {
      panel.setAttribute('aria-hidden', 'true');
      // A closed drawer is off-screen but its links are still in the DOM: inert keeps them out of
      // the tab order (aria-hidden alone leaves focusable controls inside a hidden region).
      panel.inert = true;
      panel.classList.remove('qnav-open');
      if (backdrop) {
        backdrop.classList.remove('qnav-open');
      }
      btn.setAttribute('aria-expanded', 'false');
      document.body.classList.remove('admin-qnav-body-lock');
      // Reset search when closing
      if (searchInput?.value) {
        searchInput.value = '';
        filterTiles('');
      }
      btn.focus();
    }

    // Burger button toggles panel
    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (panel.classList.contains('qnav-open')) {
        closePanel();
      } else {
        openPanel();
      }
    });

    // Close button
    if (closeBtn) {
      closeBtn.addEventListener('click', closePanel);
    }

    // Backdrop click closes
    if (backdrop) {
      backdrop.addEventListener('click', closePanel);
    }

    // Escape key closes
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && panel.classList.contains('qnav-open')) {
        closePanel();
      }
    });

    // Search filter
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        filterTiles(searchInput.value.trim().toLowerCase());
      });
      // Arrow-down from search focuses first visible tile
      searchInput.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          const firstTile = panel.querySelector('.admin-qnav-tile:not([hidden])');
          if (firstTile) {
            firstTile.focus();
          }
        }
      });
    }

    // Focus trap inside panel
    panel.addEventListener('keydown', e => {
      if (e.key !== 'Tab') {
        return;
      }
      const focusable = Array.from(
        panel.querySelectorAll('button, a[href], input, [tabindex]:not([tabindex="-1"])')
      ).filter(el => {
        return !el.hidden && el.offsetParent !== null;
      });
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });

    // Mark the tile for the current page as active
    highlightActiveTile();
  }

  /**
   * Filter Quick Nav tiles by a search query string.
   * Hides groups that have no matching tiles.
   *
   * @param {string} query - lower-case search term
   */
  function filterTiles(query) {
    const groups = document.querySelectorAll('.admin-qnav-group');
    const noResults = document.getElementById('adminQnavNoResults');
    let visibleCount = 0;

    groups.forEach(group => {
      const tiles = group.querySelectorAll('.admin-qnav-tile');
      let groupVisible = 0;
      tiles.forEach(tile => {
        const label = tile.getAttribute('data-label') || '';
        const matches = !query || label.includes(query);
        tile.hidden = !matches;
        if (matches) {
          groupVisible++;
        }
      });
      group.hidden = groupVisible === 0;
      visibleCount += groupVisible;
    });

    if (noResults) {
      noResults.hidden = visibleCount > 0;
    }
  }

  /**
   * Add `.active` / `aria-current="page"` to the Quick Nav tile that
   * corresponds to the current browser path.
   */
  function highlightActiveTile() {
    const currentPath = window.location.pathname.replace(/\.html$/, '');
    const tiles = document.querySelectorAll('.admin-qnav-tile');
    tiles.forEach(tile => {
      const href = tile.getAttribute('href');
      const isActive = href ? currentPath === href || currentPath.startsWith(`${href}/`) : false;
      tile.classList.toggle('active', isActive);
      if (isActive) {
        tile.setAttribute('aria-current', 'page');
      } else {
        tile.removeAttribute('aria-current');
      }
    });
  }

  /**
   * User dropdown menu toggle
   */
  function initUserDropdown() {
    const userBtn = document.getElementById('adminUserBtn');
    const dropdownMenu = document.getElementById('adminDropdownMenu');

    if (userBtn && dropdownMenu) {
      userBtn.addEventListener('click', e => {
        e.stopPropagation();
        const isOpen = dropdownMenu.classList.toggle('show');
        userBtn.setAttribute('aria-expanded', String(isOpen));
      });

      // Close dropdown when clicking outside
      document.addEventListener('click', e => {
        if (!userBtn.contains(e.target) && !dropdownMenu.contains(e.target)) {
          dropdownMenu.classList.remove('show');
          userBtn.setAttribute('aria-expanded', 'false');
        }
      });

      // Close dropdown when pressing Escape
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && dropdownMenu.classList.contains('show')) {
          dropdownMenu.classList.remove('show');
          userBtn.setAttribute('aria-expanded', 'false');
          userBtn.focus();
        }
      });
    }
  }

  /**
   * Fetch and display database status
   */
  function initDatabaseStatus() {
    const statusBadge = document.getElementById('dbStatusBadge');
    if (!statusBadge) {
      return;
    }

    updateDatabaseStatus();

    // Refresh status every 30 seconds
    setInterval(updateDatabaseStatus, 30000);
  }

  function updateDatabaseStatus() {
    const statusBadge = document.getElementById('dbStatusBadge');
    if (!statusBadge) {
      return;
    }

    // Try to fetch database status from API
    fetch('/api/v1/admin/db-status', {
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
      },
    })
      .then(response => {
        if (!response.ok) {
          throw new Error('Failed to fetch status');
        }
        return response.json();
      })
      .then(data => {
        const dbType = data.dbType || 'unknown';
        const dot = '<span class="db-status-dot"></span>';

        if (dbType === 'mongodb') {
          statusBadge.className = 'db-status-badge db-mongodb';
          statusBadge.innerHTML = `${dot} MongoDB`;
          statusBadge.title = 'Connected to MongoDB';
          statusBadge.setAttribute('aria-label', 'Database status: Connected to MongoDB');
        } else if (dbType === 'local') {
          statusBadge.className = 'db-status-badge db-local';
          statusBadge.innerHTML = `${dot} Local Storage`;
          statusBadge.title = 'Using local file storage';
          statusBadge.setAttribute('aria-label', 'Database status: Using local file storage');
        } else {
          statusBadge.className = 'db-status-badge db-loading';
          statusBadge.innerHTML = `${dot} Unknown`;
          statusBadge.title = 'Database status unknown';
          statusBadge.setAttribute('aria-label', 'Database status: Unknown');
        }
      })
      .catch(error => {
        console.error('Failed to fetch database status:', error);
        // A failed status check isn't proof the DB fell back to local
        // storage — that used to be asserted here, which falsely tells the
        // admin their data isn't persisting to the real database on what
        // may just be a transient network blip. Show "Unknown" instead.
        statusBadge.className = 'db-status-badge db-loading';
        statusBadge.innerHTML = '<span class="db-status-dot"></span> Unknown';
        statusBadge.title = 'Could not check database status';
        statusBadge.setAttribute('aria-label', 'Database status: Could not check database status');
      });
  }

  /**
   * Highlight the active page in navigation
   */
  function highlightActivePage() {
    const currentPath = window.location.pathname.replace(/\.html$/, '');
    const navLinks = document.querySelectorAll('.admin-nav-btn');

    navLinks.forEach(link => {
      const href = link.getAttribute('href');
      // Exact match or sub-path (e.g. /admin-suppliers/123) — but NOT prefix-only
      // (e.g. /admin-content must NOT match /admin-content-dates)
      const isActive = href ? currentPath === href || currentPath.startsWith(`${href}/`) : false;
      if (isActive) {
        link.classList.add('active');
        link.setAttribute('aria-current', 'page');
      } else {
        link.classList.remove('active');
        link.removeAttribute('aria-current');
      }
    });

    // Scroll the active nav link into view so it's always visible
    // (the navbar overflows horizontally when there are many items)
    const activeLink = document.querySelector('.admin-top-navbar .admin-nav-btn.active');
    if (activeLink) {
      activeLink.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
    }
  }

  /**
   * Populate navbar user avatar and display name from the current session
   */
  function updateNavbarUser() {
    fetch('/api/v1/auth/me', { credentials: 'include' })
      .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(data => {
        const user = data.user || data;
        const fullName = user.name || user.displayName || '';
        // For email-only accounts, use the part before '@'
        const displayName = fullName || (user.email ? user.email.split('@')[0] : 'Admin');
        const initial = displayName.charAt(0).toUpperCase();

        const avatarEl = document.querySelector('.admin-user-avatar');
        if (avatarEl) {
          avatarEl.textContent = initial;
        }

        const labelEl = document.querySelector('.admin-user-btn > span');
        if (labelEl) {
          labelEl.textContent = displayName.split(' ')[0];
        }
      })
      .catch(() => {
        // Session not available — leave the default "A" / "Admin" labels
      });
  }

  /**
   * Initialize and update badge counts
   */
  function initBadgeCounts() {
    // Update badge counts from API
    updateBadgeCounts();

    // Refresh counts every 60 seconds
    setInterval(updateBadgeCounts, 60000);
  }

  // Show a nav badge's count, or hide it when the count is zero (no-op if the badge is not on this page)
  function setNavBadge(badgeId, count) {
    const badge = document.getElementById(badgeId);
    if (!badge) {
      return;
    }
    if (count > 0) {
      badge.textContent = count;
      badge.style.display = 'flex';
    } else {
      badge.style.display = 'none';
    }
  }

  function updateBadgeCounts() {
    // Fetch badge counts from dedicated endpoint
    fetch('/api/admin/badge-counts', {
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
      },
    })
      .then(response => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: Failed to fetch badge counts`);
        }
        return response.json();
      })
      .then(data => {
        // Check for error in response
        if (data.error) {
          throw new Error(data.error);
        }

        // Update badge counts if elements exist
        const pending = data.pending || {};
        // Pages with their own tab badges (e.g. the External tab of Enquiries) reuse these counts
        window.AdminPendingCounts = pending;
        document.dispatchEvent(new CustomEvent('admin:pending-counts', { detail: pending }));

        // Each badge shows its count, or hides when there is nothing waiting
        setNavBadge('navBadgeSuppliers', pending.suppliers || 0);
        setNavBadge('navBadgePackages', pending.packages || 0);
        // Public calendar: pending publishing requests + open event reports
        setNavBadge('navBadgePublicCalendar', pending.publicCalendarRequests || 0);
        // Moderation: reviews, photos and content reports all wait in one place
        setNavBadge(
          'navBadgeModeration',
          (pending.reviews || 0) + (pending.photos || 0) + (pending.reports || 0)
        );
        // Open tickets: support tickets plus new enquiries from VEXI, Chlo and other integrated sites
        setNavBadge(
          'openTicketsBadge',
          (pending.tickets || data.openTickets || 0) + (pending.externalContacts || 0)
        );
        // Locations: auto-published cities never reviewed by a human
        setNavBadge('navBadgeLocations', pending.locations || 0);
      })
      .catch(error => {
        console.error('Failed to fetch badge counts:', error);
        // Display error to user
        const errorContainer = document.getElementById('navErrorContainer');
        if (errorContainer) {
          errorContainer.textContent = 'Failed to load badge counts';
          errorContainer.classList.remove('is-hidden');
          // Hide error after 5 seconds
          setTimeout(() => {
            errorContainer.classList.add('is-hidden');
          }, 5000);
        }
      });
  }

  /**
   * Refresh button handler
   */
  function initRefreshButton() {
    const refreshBtn = document.getElementById('navRefreshBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => {
        // Trigger spin animation via CSS class
        refreshBtn.classList.add('spinning');
        refreshBtn.addEventListener(
          'animationend',
          () => {
            refreshBtn.classList.remove('spinning');
          },
          { once: true }
        );

        // Refresh data
        updateDatabaseStatus();
        updateBadgeCounts();

        // Trigger page-specific refresh, or fall back to full reload after animation completes
        if (typeof window.refreshDashboardData === 'function') {
          window.refreshDashboardData();
        } else {
          setTimeout(() => window.location.reload(), 600);
        }
      });
    }
  }

  /**
   * Logout handler
   */
  function initLogoutButton() {
    const logoutBtn = document.getElementById('adminLogoutBtn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async e => {
        e.preventDefault();
        // The styled dialog is loaded on every admin page; if it ever is not, signing out is harmless, so carry on
        const shared = window.AdminShared;
        const confirmed =
          typeof shared?.showConfirmModal === 'function'
            ? await shared.showConfirmModal({
                title: 'Sign out',
                message: 'Are you sure you want to sign out?',
                confirmText: 'Sign out',
                type: 'info',
              })
            : true;
        if (confirmed) {
          try {
            // Call POST logout endpoint. If the page's token has not loaded yet,
            // fetch one so the session cookie is really cleared.
            if (!window.__CSRF_TOKEN__) {
              const tokenRes = await fetch('/api/v1/csrf-token', { credentials: 'include' });
              if (tokenRes.ok) {
                window.__CSRF_TOKEN__ = (await tokenRes.json()).csrfToken;
              }
            }
            await fetch('/api/v1/auth/logout', {
              method: 'POST',
              headers: { 'X-CSRF-Token': window.__CSRF_TOKEN__ || '' },
              credentials: 'include',
            });
          } catch {
            /* Ignore logout errors */
          }
          // Clear any auth-related storage
          try {
            localStorage.removeItem('eventflow_onboarding_new');
            sessionStorage.clear();
          } catch {
            /* Ignore storage errors */
          }
          // Force full reload with cache-busting to ensure clean state
          window.location.href = `/?t=${Date.now()}`;
        }
      });
    }
  }

  // ── Admin Notification Bell ────────────────────────────────────────────────
  //
  // Polls /api/admin/notifications/unread-count every 30s (faster than the
  // 60s badge-count poll so the admin learns about new tickets sooner).
  // When the bell is clicked, loads the full list and renders the panel.
  // Clicking a notification marks it as read and navigates to its actionUrl.

  function formatNotifTime(isoString) {
    if (!isoString) {
      return '';
    }
    try {
      const date = new Date(isoString);
      const diff = Date.now() - date.getTime();
      const mins = Math.floor(diff / 60000);
      if (mins < 1) {
        return 'just now';
      }
      if (mins < 60) {
        return `${mins}m ago`;
      }
      const hrs = Math.floor(mins / 60);
      if (hrs < 24) {
        return `${hrs}h ago`;
      }
      return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    } catch {
      return '';
    }
  }

  function getNotifIcon(type, metadata) {
    // External contact notifications use type='system' with metadata.category='external_contact'
    if (type === 'system' && metadata && metadata.category === 'external_contact') {
      return (
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"' +
        ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>' +
        '<line x1="9" y1="10" x2="15" y2="10"/></svg>'
      );
    }
    const icons = {
      ticket:
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/></svg>',
      message:
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
      review:
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
      system:
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
      // The remaining entries in NOTIFICATION_TYPES (models/index.js) — added
      // here alongside matching .admin-notif-item-icon--{type} backgrounds in
      // admin-enhanced.css. Without both, a notification of one of these
      // types fell through to the white "system" icon on the default
      // (uncoloured, white) circle — a white icon on a white background,
      // effectively invisible.
      reminder:
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
      approval:
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
      update:
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>',
      marketing:
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>',
      booking:
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
      payment:
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="4" width="22" height="16" rx="2" ry="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>',
      announcement:
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>',
    };
    return icons[type] || icons.system;
  }

  async function fetchUnreadCount() {
    try {
      const res = await fetch('/api/admin/notifications/unread-count', { credentials: 'include' });
      if (!res.ok) {
        return;
      }
      const data = await res.json();
      updateNotifBadge(data.count || 0);
    } catch {
      /* non-blocking */
    }
  }

  function updateNotifBadge(count) {
    const badge = document.getElementById('adminNotifBadge');
    const btn = document.getElementById('adminNotifBellBtn');
    if (!badge) {
      return;
    }
    if (count > 0) {
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.hidden = false;
      if (btn) {
        btn.classList.add('admin-notif-bell--has-unread');
      }
    } else {
      badge.hidden = true;
      if (btn) {
        btn.classList.remove('admin-notif-bell--has-unread');
      }
    }
  }

  async function loadNotifPanel() {
    const body = document.getElementById('adminNotifPanelBody');
    if (!body) {
      return;
    }
    body.innerHTML = '<div class="admin-notif-loading">Loading…</div>';

    try {
      const res = await fetch('/api/admin/notifications?limit=20', { credentials: 'include' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      const notifications = data.notifications || [];

      if (!notifications.length) {
        body.innerHTML = '<div class="admin-notif-empty"><p>No notifications yet.</p></div>';
        return;
      }

      body.innerHTML = notifications
        .map(n => {
          const isUnread = !n.isRead;
          const icon = getNotifIcon(n.type, n.metadata);
          const time = formatNotifTime(n.createdAt);
          const href = n.actionUrl || '#';
          return `<div class="admin-notif-item ${isUnread ? 'admin-notif-item--unread' : ''}"
                     data-notif-id="${escapeHtml(String(n.id))}" data-action-url="${escapeHtml(href)}">
          <span class="admin-notif-item-icon admin-notif-item-icon--${n.type || 'system'}" aria-hidden="true">${icon}</span>
          <div class="admin-notif-item-body">
            <p class="admin-notif-item-title">${escapeHtml(n.title || 'Notification')}</p>
            <p class="admin-notif-item-msg">${escapeHtml(n.message || '')}</p>
            <span class="admin-notif-item-time">${time}</span>
          </div>
          ${isUnread ? '<span class="admin-notif-unread-dot" aria-label="Unread"></span>' : ''}
        </div>`;
        })
        .join('');

      // Wire click handlers
      body.querySelectorAll('.admin-notif-item').forEach(item => {
        item.addEventListener('click', async () => {
          const id = item.dataset.notifId;
          const url = item.dataset.actionUrl;
          item.classList.remove('admin-notif-item--unread');
          const dot = item.querySelector('.admin-notif-unread-dot');
          if (dot) {
            dot.remove();
          }

          // Mark as read (fire and forget)
          try {
            await fetch(`/api/admin/notifications/${id}/read`, {
              method: 'PATCH',
              credentials: 'include',
              headers: window.__CSRF_TOKEN__ ? { 'X-CSRF-Token': window.__CSRF_TOKEN__ } : {},
            });
          } catch {
            /* non-blocking */
          }

          await fetchUnreadCount();
          // Only follow same-site URLs; never javascript:/data: or off-site. Resolve
          // against the page so URL-parser quirks (stripped tab/CR/LF) can't sneak
          // a protocol-relative URL past a string check.
          let target = null;
          if (url && url !== '#' && url.startsWith('/')) {
            try {
              const resolved = new URL(url, window.location.origin);
              if (resolved.origin === window.location.origin) {
                target = resolved.pathname + resolved.search + resolved.hash;
              }
            } catch {
              /* invalid URL — stay on page */
            }
          }
          if (target) {
            window.location.href = target;
          }
        });
      });
    } catch {
      body.innerHTML = '<div class="admin-notif-empty"><p>Failed to load notifications.</p></div>';
    }
  }

  /**
   * Position the admin notification panel so it is always within the viewport.
   *
   * Root-cause of the original bug: the panel was `position:absolute` inside
   * `.admin-notif-bell-wrap` (which has `position:relative`).  On mobile the
   * bell wrap sits at approximately x=240–260 on a 390 px screen, so with
   * `right:0; width:360px` the panel's left edge was at ~260-360 = -100 px —
   * 100 px off the left of the viewport.  The old CSS `@media(max-width:480px)`
   * override (`right:-8px`) still anchored to the same container and did not
   * solve the problem.
   *
   * Fix: switch to `position:fixed` via inline style so the panel is always
   * positioned relative to the viewport, with `top` computed from the button's
   * `getBoundingClientRect()` so it still opens directly below the bell.
   */
  function positionAdminNotifPanel(panel, btn) {
    const btnRect = btn.getBoundingClientRect();
    const vw      = window.innerWidth;
    const top     = Math.round(btnRect.bottom + 8);

    if (vw <= 600) {
      // ── Mobile / narrow tablet ────────────────────────────────────────────
      // Pin the panel to viewport edges with 12 px clearance on each side.
      panel.style.position   = 'fixed';
      panel.style.top        = `${top  }px`;
      panel.style.left       = '12px';
      panel.style.right      = '12px';
      panel.style.width      = 'auto';
      panel.style.maxWidth   = 'none';
      panel.style.boxSizing  = 'border-box';
    } else {
      // ── Desktop / wide tablet ─────────────────────────────────────────────
      // Right-align to the bell button and clamp both edges to the viewport.
      const PANEL_W  = 360;
      const MARGIN   = 12;
      let rightEdge  = Math.round(btnRect.right);
      rightEdge      = Math.min(rightEdge, vw - MARGIN);    // clamp right
      let leftEdge   = rightEdge - PANEL_W;
      leftEdge       = Math.max(leftEdge, MARGIN);          // clamp left
      rightEdge      = leftEdge + PANEL_W;

      panel.style.position   = 'fixed';
      panel.style.top        = `${top  }px`;
      panel.style.left       = `${leftEdge  }px`;
      panel.style.right      = '';
      panel.style.width      = `${PANEL_W  }px`;
      panel.style.maxWidth   = 'calc(100vw - 24px)';
      panel.style.boxSizing  = 'border-box';
    }
  }

  function clearAdminNotifPanelStyles(panel) {
    ['position','top','left','right','width','maxWidth','boxSizing'].forEach(p => {
      panel.style[p] = '';
    });
  }

  function toggleNotifPanel(open) {
    const panel = document.getElementById('adminNotifPanel');
    const btn   = document.getElementById('adminNotifBellBtn');
    if (!panel || !btn) {
      return;
    }
    notifPanelOpen = open;
    btn.setAttribute('aria-expanded', String(open));

    if (open) {
      positionAdminNotifPanel(panel, btn);
      panel.hidden = false;
      loadNotifPanel();
      document.addEventListener('click', closeNotifOnOutsideClick, true);
      document.addEventListener('keydown', closeNotifOnEscape);
    } else {
      clearAdminNotifPanelStyles(panel);
      panel.hidden = true;
      document.removeEventListener('click', closeNotifOnOutsideClick, true);
      document.removeEventListener('keydown', closeNotifOnEscape);
    }
  }

  function closeNotifOnOutsideClick(e) {
    const wrap = document.getElementById('adminNotifWrap');
    if (wrap && !wrap.contains(e.target)) {
      toggleNotifPanel(false);
    }
  }

  function closeNotifOnEscape(e) {
    if (e.key === 'Escape' || e.key === 'Esc') {
      toggleNotifPanel(false);
      document.getElementById('adminNotifBellBtn') &&
        document.getElementById('adminNotifBellBtn').focus();
    }
  }

  function initNotifBell() {
    const bellBtn = document.getElementById('adminNotifBellBtn');
    if (!bellBtn) {
      return;
    }

    bellBtn.addEventListener('click', e => {
      e.stopPropagation();
      toggleNotifPanel(!notifPanelOpen);
    });

    const markAllBtn = document.getElementById('adminNotifMarkAllBtn');
    if (markAllBtn) {
      markAllBtn.addEventListener('click', async () => {
        try {
          await fetch('/api/admin/notifications/read-all', {
            method: 'POST',
            credentials: 'include',
            headers: window.__CSRF_TOKEN__ ? { 'X-CSRF-Token': window.__CSRF_TOKEN__ } : {},
          });
          updateNotifBadge(0);
          await loadNotifPanel();
        } catch {
          /* non-blocking */
        }
      });
    }

    // Initial count fetch + poll every 30s
    fetchUnreadCount();
    if (notifPollInterval) {
      clearInterval(notifPollInterval);
    }
    notifPollInterval = setInterval(fetchUnreadCount, 30000);
  }

  function escapeHtml(str) {
    if (typeof str !== 'string') {
      return '';
    }
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
})();
