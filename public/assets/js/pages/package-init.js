/* global PackageGallery */
window.__EF_PAGE__ = 'package';

document.addEventListener('DOMContentLoaded', () => {
  const urlParams = new URLSearchParams(window.location.search);
  const slug = urlParams.get('slug');
  const id = urlParams.get('id') || urlParams.get('packageId');
  const pathMatch = window.location.pathname.match(/^\/package\/([^/?#]+)\/?$/);
  const pathSlug = pathMatch ? decodeURIComponent(pathMatch[1]) : '';

  if (!slug && !id && !pathSlug) {
    document.getElementById('package-loading').style.display = 'none';
    document.getElementById('package-error').style.display = 'block';
    return;
  }

  // Prefer clean path/slug for SEO-friendly URLs; fall back to id-based lookup.
  const slugOrId = encodeURIComponent(pathSlug || slug || id);

  // Fetch package data and current user in parallel
  Promise.all([
    fetch(`/api/packages/${slugOrId}`).then(res => {
      if (!res.ok) {
        throw new Error('Package not found');
      }
      return res.json();
    }),
    fetch('/api/v1/auth/me', { credentials: 'include' })
      .then(res => (res.ok ? res.json() : { user: null }))
      .catch(() => ({ user: null })),
  ])
    .then(([data, authData]) => {
      const { package: pkg, supplier, categories } = data;
      const currentUser = authData && authData.user ? authData.user : null;

      document.getElementById('package-loading').style.display = 'none';
      document.getElementById('package-content').style.display = 'block';

      document.title = `${pkg.title} — Event-Flow.co.uk`;

      // Breadcrumb
      if (categories && categories.length > 0) {
        document.getElementById('breadcrumb-category').innerHTML = categories
          .map(c => {
            const href = window.EventFlowCategoryLink
              ? window.EventFlowCategoryLink.categoryHref(c)
              : `/suppliers?category=${encodeURIComponent(c.name || c.slug || '')}`;
            return `<a href="${href}" style="text-decoration:none;color:inherit;">${c.name}</a>`;
          })
          .join(' · ');
        // Show the category segment (hidden by default to avoid 'Home › › Package')
        const catGroup = document.getElementById('breadcrumb-category-group');
        if (catGroup) {
          catGroup.style.display = '';
        }
      }
      document.getElementById('breadcrumb-package').textContent = pkg.title;

      // Gallery — prefer resolvedGallery (pre-normalised by API, each item has a
      // guaranteed `url` field and placeholder entries removed) over the raw gallery.
      // When resolvedGallery is absent (older API or cached response) fall back to
      // the raw gallery with our own filtering.
      const rawGallery = pkg.resolvedGallery || pkg.gallery || [];
      const PLACEHOLDER_PATH = '/assets/images/placeholders/';
      const validGalleryImages = rawGallery.filter(img => {
        if (!img) {
          return false;
        }
        const url =
          typeof img === 'string'
            ? img
            : img.url || img.src || img.path || img.image || img.originalUrl || img.thumbnail || '';
        return url && !url.includes(PLACEHOLDER_PATH);
      });
      // Use filtered gallery; if empty, fall back to pkg.image (already normalised by API).
      const galleryImages =
        validGalleryImages.length > 0
          ? validGalleryImages
          : pkg.image && !pkg.image.includes(PLACEHOLDER_PATH)
            ? [{ url: pkg.image }]
            : [];
      if (galleryImages.length > 0 && typeof PackageGallery !== 'undefined') {
        new PackageGallery('package-gallery-container', galleryImages);
      }

      // Title + badges
      document.getElementById('package-title').textContent = pkg.title;
      if (pkg.featured || pkg.isFeatured) {
        document.getElementById('package-featured-badge').style.display = 'inline-flex';
      }
      if (pkg.isTest) {
        document.getElementById('package-test-badge').style.display = 'inline-flex';
      }

      // Categories
      if (categories && categories.length > 0) {
        document.getElementById('package-categories').innerHTML = categories
          .map(c => {
            const href = window.EventFlowCategoryLink
              ? window.EventFlowCategoryLink.categoryHref(c)
              : `/suppliers?category=${encodeURIComponent(c.name || c.slug || '')}`;
            return `<a href="${href}" class="pkg-category-pill">${c.icon || ''} ${c.name}</a>`;
          })
          .join('');
      }

      // Price + location
      const rawPrice = pkg.price_display || pkg.price;
      const formatted = rawPrice
        ? /^\d+(\.\d+)?$/.test(String(rawPrice))
          ? `£${rawPrice}`
          : rawPrice
        : null;
      const priceEl = document.getElementById('package-price');
      if (priceEl) {
        if (formatted) {
          priceEl.textContent = formatted;
          priceEl.classList.remove('price-not-set');
        } else {
          priceEl.textContent = 'Price not set';
          priceEl.classList.add('price-not-set');
        }
      }
      if (pkg.location) {
        document.getElementById('package-location').innerHTML = `📍 ${pkg.location}`;
      }

      // Description
      document.getElementById('package-description').textContent =
        pkg.description || 'No description available.';

      // Tags
      if (pkg.tags && pkg.tags.length > 0) {
        document.getElementById('package-tags').innerHTML = pkg.tags
          .map(t => `<span class="pkg-tag">#${t}</span>`)
          .join('');
      }

      // Event types
      if (pkg.eventTypes && pkg.eventTypes.length > 0) {
        const etSection = document.getElementById('package-event-types-section');
        if (etSection) {
          etSection.style.display = 'block';
        }
        const etContainer = document.getElementById('package-event-types');
        if (etContainer) {
          // Human-readable labels and distinct emojis for each event type
          const EVENT_DISPLAY = {
            wedding: { label: 'Wedding', emoji: '💍' },
            birthday: { label: 'Birthday', emoji: '🎂' },
            corporate: { label: 'Corporate', emoji: '💼' },
            anniversary: { label: 'Anniversary', emoji: '🥂' },
            christening: { label: 'Christening', emoji: '✨' },
            graduation: { label: 'Graduation', emoji: '🎓' },
            engagement: { label: 'Engagement', emoji: '💎' },
            other: { label: 'Other', emoji: '🎉' },
          };
          etContainer.innerHTML = pkg.eventTypes
            .map(et => {
              const key = typeof et === 'string' ? et.toLowerCase() : String(et).toLowerCase();
              const display = EVENT_DISPLAY[key] || {
                label: key.charAt(0).toUpperCase() + key.slice(1),
                emoji: '🎉',
              };
              return `<span class="pkg-event-type-pill"><span aria-hidden="true">${display.emoji}</span> ${display.label}</span>`;
            })
            .join('');
        }
      }

      // ── Supplier sidebar widget ──────────────────────────────
      buildSupplierSidebar(supplier, pkg, currentUser);

      // ── Package action buttons ───────────────────────────────
      wirePackageActions(pkg, supplier, currentUser);
    })
    .catch(err => {
      if (window.DEBUG) {
        console.warn('Package details unavailable:', err.message);
      }
      document.getElementById('package-loading').style.display = 'none';
      document.getElementById('package-error').style.display = 'block';
    });
});

function isUsableSupplierProfileImageUrl(value) {
  if (!value || typeof value !== 'string') {
    return false;
  }
  const url = value.trim();
  return /^(https?:\/\/[^\s]+|\/[^/\\:][^:]*)$/i.test(url);
}

function getSupplierProfileImage(supplier) {
  const candidates = [
    supplier?.profilePhotoUrl,
    supplier?.displayAvatarUrl,
    supplier?.avatarUrl,
    supplier?.profileImage,
    supplier?.logo,
  ];
  const imageUrl = candidates.find(isUsableSupplierProfileImageUrl);
  return typeof imageUrl === 'string' ? imageUrl.trim() : '';
}

/** Fill the sidebar avatar: the supplier's profile photo, or their initial on a colour. */
function renderSupplierAvatar(supplier) {
  // Avatar — shared initials/color logic, see
  // public/assets/js/utils/supplier-avatar.js.
  const avatarEl = document.getElementById('pkg-sup-avatar');
  const initial = window.EFSupplierAvatar.getSupplierInitials(supplier.name);
  const avatarGradient = window.EFSupplierAvatar.getSupplierAvatarGradient(supplier);

  function showAvatarInitial() {
    avatarEl.innerHTML = '';
    avatarEl.style.background = avatarGradient;
    avatarEl.textContent = initial;
  }

  const supplierProfileImage = getSupplierProfileImage(supplier);

  if (supplierProfileImage) {
    const img = document.createElement('img');
    img.src = supplierProfileImage;
    img.alt = `${supplier.name} profile photo`;
    img.addEventListener('error', showAvatarInitial);
    avatarEl.appendChild(img);
  } else {
    showAvatarInitial();
  }
}

/** Fill the category and location lines of the sidebar. */
function renderSupplierMeta(supplier) {
  // Meta (category + location)
  const metaEl = document.getElementById('pkg-sup-meta');
  // Built from text nodes: category and location are typed by the supplier, so they are never markup.
  const metaItems = [
    ['📂', supplier.category],
    ['📍', supplier.location],
  ].filter(([, value]) => value);
  metaEl.textContent = '';
  metaItems.forEach(([icon, value]) => {
    const item = document.createElement('div');
    item.className = 'pkg-sup-meta-item';
    const iconEl = document.createElement('span');
    iconEl.textContent = icon;
    item.append(iconEl, ` ${value}`);
    metaEl.appendChild(item);
  });
  if (!metaItems.length) {
    metaEl.style.display = 'none';
  }
}

/** Show the supplier's subscription tier as a badge, when they have one. */
function renderSupplierTier(supplier) {
  // Tier badge
  const tierEl = document.getElementById('pkg-sup-tier');
  const tier = supplier.subscriptionTier || supplier.subscription?.tier;
  if (tier) {
    const tierMap = {
      pro_plus: { label: 'Professional Plus', bg: '#7c3aed', icon: '💎' },
      pro: { label: 'Professional', bg: '#d97706', icon: '⭐' },
      featured: { label: 'Featured', bg: '#0b8073', icon: '✨' },
    };
    const t = tierMap[tier] || { label: tier, bg: '#6b7280', icon: '' };
    tierEl.innerHTML = `<span style="display:inline-flex;align-items:center;gap:4px;
                      background:${t.bg};color:#fff;padding:2px 10px;
                      border-radius:20px;font-size:0.75rem;font-weight:700;">
           ${t.icon} ${t.label}
         </span>`;
  }
}

/** Save / unsave the supplier on the shortlist when the button is clicked. */
function wireSaveClick(saveBtn, supplier, supplierProfileImage, supplierProfileHref) {
  saveBtn.addEventListener('click', async () => {
    const mgr = window.shortlistManager;
    // Auth gate — redirect unauthenticated users
    if (!mgr || !mgr.isAuthenticated) {
      const returnTo = window.location.pathname + window.location.search;
      window.location.href = `/auth?redirect=${encodeURIComponent(returnTo)}&intent=save`;
      return;
    }
    const isActive = saveBtn.classList.contains('sp-btn--shortlist-active');
    if (isActive) {
      await mgr.removeItem('supplier', supplier.id);
      saveBtn.classList.replace('sp-btn--shortlist-active', 'sp-btn--shortlist');
      saveBtn.innerHTML = '♡ Save Supplier';
      saveBtn.setAttribute('aria-label', 'Save supplier to shortlist');
    } else {
      await mgr.addItem({
        type: 'supplier',
        id: supplier.id,
        name: supplier.name,
        category: supplier.category || '',
        location: supplier.location || '',
        imageUrl: supplierProfileImage,
        href: supplierProfileHref,
      });
      saveBtn.classList.replace('sp-btn--shortlist', 'sp-btn--shortlist-active');
      saveBtn.innerHTML = '❤️ Saved';
      saveBtn.setAttribute('aria-label', 'Remove from shortlist');
    }
  });
}

/** Set up the message button: unavailable, own listing, or a quick-compose to the supplier. */
function wireMessageButton(supplier, pkg, currentUser, isSupplierFallback, supplierProfileImage) {
  // Message button — wire up QuickComposeV4
  const msgBtn = document.getElementById('pkg-message-btn');
  const isOwnSupplier =
    currentUser && supplier.ownerUserId && currentUser.id === supplier.ownerUserId;

  if (isSupplierFallback) {
    msgBtn.disabled = true;
    msgBtn.setAttribute('aria-label', 'Supplier contact is currently unavailable');
    msgBtn.style.opacity = '0.45';
    msgBtn.style.cursor = 'not-allowed';
    msgBtn.textContent = 'Contact unavailable';
  } else if (isOwnSupplier) {
    // Supplier viewing their own package — disable message button
    msgBtn.disabled = true;
    msgBtn.setAttribute('aria-label', 'This is your own listing');
    msgBtn.style.opacity = '0.45';
    msgBtn.style.cursor = 'not-allowed';
    msgBtn.textContent = '✉️ Your listing';
  } else {
    if (supplier.ownerUserId) {
      msgBtn.dataset.recipientId = supplier.ownerUserId;
    }
    msgBtn.dataset.contextType = 'package';
    msgBtn.dataset.contextId = pkg.id || '';
    msgBtn.dataset.contextTitle = pkg.title || '';
    if (supplierProfileImage) {
      msgBtn.dataset.contextImage = supplierProfileImage;
    }

    // Auth gate for message button (before QuickComposeV4 fires)
    msgBtn.addEventListener('click', e => {
      const mgr = window.shortlistManager;
      if (!mgr || !mgr.isAuthenticated) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const returnTo = window.location.pathname + window.location.search;
        window.location.href = `/auth?redirect=${encodeURIComponent(returnTo)}&intent=message`;
      }
    });
  }
}

/**
 * Populate and wire the supplier sidebar widget.
 * Mirrors the Save / View Profile / Message pattern from the suppliers page.
 */
function buildSupplierSidebar(supplier, pkg, currentUser) {
  const sidebar = document.getElementById('pkg-supplier-sidebar');
  if (!sidebar || !supplier) {
    return;
  }

  renderSupplierAvatar(supplier);
  const supplierProfileImage = getSupplierProfileImage(supplier);

  // Name
  document.getElementById('pkg-sup-name').textContent = supplier.name || 'Supplier';

  // Blurb
  const blurbEl = document.getElementById('pkg-sup-blurb');
  const blurb = supplier.blurb || supplier.description_short || '';
  if (blurb) {
    blurbEl.textContent = blurb;
  } else {
    blurbEl.style.display = 'none';
  }

  renderSupplierTier(supplier);

  renderSupplierMeta(supplier);

  // View Profile link
  const viewBtn = document.getElementById('pkg-view-profile-btn');
  const isSupplierFallback = supplier.isPackageSupplierFallback === true;
  let supplierProfileHref = '/suppliers';
  if (isSupplierFallback) {
    viewBtn.href = '/suppliers';
    viewBtn.textContent = 'Browse Suppliers';
    viewBtn.setAttribute('aria-label', 'Browse available suppliers');
    if (!blurb) {
      blurbEl.textContent =
        'Supplier profile details are currently unavailable, but this package information is still available.';
      blurbEl.style.display = '';
    }
  } else if (supplier.id) {
    supplierProfileHref = window.EventFlowSupplierLink
      ? window.EventFlowSupplierLink.supplierProfileHref(supplier)
      : supplier.publicProfilePath || '/suppliers';
    viewBtn.href = supplierProfileHref;
  }

  // Save / shortlist button
  const saveBtn = document.getElementById('pkg-save-btn');
  saveBtn.dataset.supplierId = supplier.id || '';
  saveBtn.dataset.supplierName = supplier.name || '';
  saveBtn.dataset.supplierCategory = supplier.category || '';
  saveBtn.dataset.supplierLocation = supplier.location || '';
  saveBtn.dataset.supplierImage = supplierProfileImage;

  if (isSupplierFallback) {
    saveBtn.disabled = true;
    saveBtn.style.opacity = '0.45';
    saveBtn.style.cursor = 'not-allowed';
    saveBtn.textContent = 'Supplier unavailable';
    saveBtn.setAttribute('aria-label', 'Supplier profile is currently unavailable');
  }

  // Reflect current shortlist state
  const sm = window.shortlistManager;
  if (sm?.isAuthenticated && sm.hasItem('supplier', supplier.id)) {
    saveBtn.classList.replace('sp-btn--shortlist', 'sp-btn--shortlist-active');
    saveBtn.innerHTML = '❤️ Saved';
    saveBtn.setAttribute('aria-label', 'Remove from shortlist');
  }

  wireSaveClick(saveBtn, supplier, supplierProfileImage, supplierProfileHref);

  wireMessageButton(supplier, pkg, currentUser, isSupplierFallback, supplierProfileImage);

  // Show the sidebar
  sidebar.style.display = '';

  // Attach QuickComposeV4 if loaded
  if (window.QuickComposeV4) {
    window.QuickComposeV4.attachAll();
  }
}

/**
 * Wire the "Save Package" and "Add to Plan" buttons.
 * Save Package uses shortlistManager (type='package').
 * Add to Plan navigates to /start with packageId + supplierId context.
 * Both gate behind auth when not logged in.
 * When the current user owns this package's supplier, both buttons are disabled.
 */
function wirePackageActions(pkg, supplier, currentUser) {
  const savePkgBtn = document.getElementById('pkg-save-package-btn');
  const addPlanBtn = document.getElementById('pkg-add-to-plan-btn');
  if (!savePkgBtn || !addPlanBtn) {
    return;
  }

  const isOwnSupplier =
    currentUser && supplier && supplier.ownerUserId && currentUser.id === supplier.ownerUserId;

  if (isOwnSupplier) {
    // Supplier viewing their own package — disable plan/save actions
    [savePkgBtn, addPlanBtn].forEach(btn => {
      btn.disabled = true;
      btn.style.opacity = '0.45';
      btn.style.cursor = 'not-allowed';
    });
    addPlanBtn.textContent = 'Your listing';
    savePkgBtn.textContent = 'Your listing';
    return;
  }

  // Reflect current shortlist state for this package
  const sm = window.shortlistManager;
  if (sm && sm.isAuthenticated && pkg.id && sm.hasItem('package', pkg.id)) {
    savePkgBtn.classList.add('pkg-btn--save-active');
    savePkgBtn.textContent = '❤️ Saved';
    savePkgBtn.setAttribute('aria-label', 'Remove this package from saved');
  }

  // Save Package handler
  savePkgBtn.addEventListener('click', async () => {
    const mgr = window.shortlistManager;
    if (!mgr || !mgr.isAuthenticated) {
      const returnTo = window.location.pathname + window.location.search;
      window.location.href = `/auth?redirect=${encodeURIComponent(returnTo)}&intent=save`;
      return;
    }
    const isActive = savePkgBtn.classList.contains('pkg-btn--save-active');
    if (isActive) {
      await mgr.removeItem('package', pkg.id);
      savePkgBtn.classList.remove('pkg-btn--save-active');
      savePkgBtn.textContent = '♡ Save Package';
      savePkgBtn.setAttribute('aria-label', 'Save this package');
    } else {
      const rawPrice = pkg.price_display || pkg.price;
      await mgr.addItem({
        type: 'package',
        id: pkg.id,
        name: pkg.title,
        category: (supplier && supplier.category) || '',
        location: pkg.location || '',
        priceHint: rawPrice ? String(rawPrice) : '',
      });
      savePkgBtn.classList.add('pkg-btn--save-active');
      savePkgBtn.textContent = '❤️ Saved';
      savePkgBtn.setAttribute('aria-label', 'Remove this package from saved');
    }
  });

  // Add to Plan handler
  addPlanBtn.addEventListener('click', () => {
    const mgr = window.shortlistManager;
    if (!mgr || !mgr.isAuthenticated) {
      const returnTo = window.location.pathname + window.location.search;
      window.location.href = `/auth?redirect=${encodeURIComponent(returnTo)}&intent=plan`;
      return;
    }
    const query = new URLSearchParams();
    if (pkg.id) {
      query.set('packageId', pkg.id);
    }
    if (supplier && supplier.id) {
      query.set('supplierId', supplier.id);
    }
    window.location.href = `/start?${query.toString()}`;
  });
}
