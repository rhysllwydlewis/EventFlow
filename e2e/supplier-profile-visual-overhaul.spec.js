import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

const TEST_ID = 'theme-test';
const supplierHtml = fs.readFileSync(path.resolve(process.cwd(), 'public/supplier.html'), 'utf8');

function makeSupplier(overrides = {}) {
  return {
    id: TEST_ID,
    name: 'Alex Example',
    tagline: 'Conference host who brings the room to life.',
    description_long:
      'Alex helps events feel alive, connected and confidently led. The profile copy is intentionally long enough to exercise the polished reading layout on desktop and mobile.',
    category: 'Entertainment',
    location: 'Greater London',
    highlights: [
      '500+ five-star reviews',
      'Hundreds of corporate events hosted',
      'Audiences of up to 1,400',
    ],
    featuredServices: ['Conference MC', 'Awards Host', 'Corporate Event Host'],
    profilePhotoUrl: '/test-assets/supplier-avatar.svg',
    emailVerified: true,
    license: 'Licensed',
    avgResponseTime: 6,
    createdAt: '2022-01-01T00:00:00.000Z',
    bannerUrl: null,
    coverImage: null,
    themeColor: null,
    heroPreset: 'blush',
    ...overrides,
  };
}

async function mockSupplierProfile(page, supplier) {
  await page.route(`**/supplier/${TEST_ID}*`, route =>
    route.fulfill({ status: 200, contentType: 'text/html', body: supplierHtml })
  );

  await page.route(`**/api/suppliers/${TEST_ID}`, route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplier) })
  );

  await page.route(`**/api/supplier-profile/${TEST_ID}/package-cards**`, route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: [
          {
            id: 'package-1',
            title: 'Signature hosting package',
            description: 'Planning support and confident event hosting from start to finish.',
            priceDisplay: 'From £750',
            imageUrl: '/test-assets/package.svg',
          },
        ],
      }),
    })
  );

  await page.route('**/api/v2/search/suppliers**', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { results: [supplier] } }),
    })
  );

  await page.route(`**/api/public/suppliers/${TEST_ID}/avatar`, route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        hasPhoto: true,
        avatarUrl: '/test-assets/supplier-avatar.svg',
        initials: 'AE',
      }),
    })
  );

  await page.route('**/test-assets/supplier-avatar.svg', route =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#f6bfd8"/><circle cx="60" cy="45" r="22" fill="#4b2034"/><path d="M24 112c4-27 18-40 36-40s32 13 36 40" fill="#4b2034"/></svg>',
    })
  );

  await page.route('**/test-assets/package.svg', route =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="#f7d7e6"/><circle cx="200" cy="150" r="70" fill="#c2185b" opacity=".5"/></svg>',
    })
  );

  await page.route('**/api/reviews**', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ reviews: [], total: 0, averageRating: 0 }),
    })
  );
}

async function openProfile(page, supplier) {
  await mockSupplierProfile(page, supplier);
  await page.goto(`/supplier/${TEST_ID}?id=${TEST_ID}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.sp-cta-card__title')).toHaveText(`Plan with ${supplier.name}`);
  await expect(page.locator('.hero-identity')).toContainText(supplier.tagline);
  await expect(page.locator('html')).toHaveAttribute('data-sp-theme-ready', 'true');
  await expect(page.locator('#hero-avatar')).toHaveAttribute('data-avatar-status', 'loaded');
}

function luminance(hex) {
  const channels = hex
    .replace('#', '')
    .match(/.{2}/g)
    .map(value => Number.parseInt(value, 16) / 255)
    .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(first, second) {
  const light = Math.max(luminance(first), luminance(second));
  const dark = Math.min(luminance(first), luminance(second));
  return (light + 0.05) / (dark + 0.05);
}

test.describe('Supplier profile visual overhaul', () => {
  test('uses the visible hero preset as the profile accent and preserves the preset hero', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openProfile(page, makeSupplier());

    const appearance = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const button = getComputedStyle(document.getElementById('btn-enquiry'));
      const hero = getComputedStyle(document.querySelector('.hero-media'));
      const highlights = getComputedStyle(document.querySelector('.sp-highlights'));
      return {
        source: document.documentElement.dataset.spThemeSource,
        heroMode: document.documentElement.dataset.spHeroMode,
        accent: root.getPropertyValue('--sp-profile-accent').trim(),
        strong: root.getPropertyValue('--sp-profile-accent-strong').trim(),
        buttonBackground: button.backgroundImage,
        heroBackground: hero.backgroundImage,
        highlightsBorder: highlights.borderTopColor,
      };
    });

    expect(appearance.source).toBe('heroPreset');
    expect(appearance.heroMode).toBe('preset');
    expect(appearance.accent).toBe('#c2185b');
    expect(appearance.strong).not.toBe('#075e56');
    expect(appearance.buttonBackground).not.toContain('rgb(11, 128, 115)');
    expect(appearance.heroBackground).toContain('rgb(194, 24, 91)');
    expect(appearance.highlightsBorder).not.toBe('rgb(169, 222, 213)');
    expect(contrastRatio(appearance.strong, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  test('places a larger supplier photograph beside the identity and polishes sidebar details', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openProfile(page, makeSupplier());

    const avatar = await page.locator('#hero-avatar').boundingBox();
    const identity = await page.locator('.hero-identity').boundingBox();
    expect(avatar).not.toBeNull();
    expect(identity).not.toBeNull();
    expect(avatar.width).toBeGreaterThanOrEqual(108);
    expect(avatar.x + avatar.width).toBeLessThan(identity.x + 8);
    expect(
      Math.abs(avatar.y + avatar.height / 2 - (identity.y + identity.height / 2))
    ).toBeLessThan(70);

    await expect(page.locator('.sp-cta-card__note')).toHaveText(
      'Typically responds in around 6 hours.'
    );
    const detailIcons = page.locator('.sp-detail-row__icon svg');
    expect(await detailIcons.count()).toBeGreaterThanOrEqual(2);
  });

  test('makes an explicit theme colour authoritative without overriding an explicit hero preset', async ({
    page,
  }) => {
    const supplier = makeSupplier({ themeColor: '#ec4899', heroPreset: 'midnight' });
    await openProfile(page, supplier);

    const state = await page.evaluate(() => ({
      source: document.documentElement.dataset.spThemeSource,
      heroMode: document.documentElement.dataset.spHeroMode,
      accent: getComputedStyle(document.documentElement)
        .getPropertyValue('--sp-profile-accent')
        .trim(),
      heroBackground: getComputedStyle(document.querySelector('.hero-media')).backgroundImage,
    }));

    expect(state.source).toBe('themeColor');
    expect(state.accent).toBe('#ec4899');
    expect(state.heroMode).toBe('preset');
    expect(state.heroBackground).toContain('rgb(15, 52, 96)');
  });

  test('keeps the portrait beside the name and avoids horizontal overflow on mobile', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openProfile(page, makeSupplier());

    const layout = await page.evaluate(() => {
      const avatar = document.getElementById('hero-avatar').getBoundingClientRect();
      const identity = document.querySelector('.hero-identity').getBoundingClientRect();
      return {
        avatarWidth: avatar.width,
        avatarRight: avatar.right,
        identityLeft: identity.left,
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
      };
    });

    expect(layout.avatarWidth).toBeGreaterThanOrEqual(72);
    expect(layout.avatarRight).toBeLessThanOrEqual(layout.identityLeft + 8);
    expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    await expect(page.locator('#btn-enquiry')).toBeVisible();
  });

  test('compacts fallback heroes and makes the contact hierarchy deliberate', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openProfile(page, makeSupplier({ heroPreset: 'midnight' }));

    const layout = await page.evaluate(() => {
      const hero = document.querySelector('.hero-media').getBoundingClientRect();
      const avatar = document.getElementById('hero-avatar').getBoundingClientRect();
      const heroButton = getComputedStyle(document.getElementById('btn-enquiry'));
      const sidebarCard = getComputedStyle(document.querySelector('.sp-contact-card'));
      const sidebarButton = getComputedStyle(document.getElementById('sidebar-btn-enquiry'));
      return {
        heroHeight: hero.height,
        heroBottom: hero.bottom,
        avatarTop: avatar.top,
        avatarBottom: avatar.bottom,
        badgesParent: document.getElementById('hero-badges').parentElement.className,
        heroButtonImage: heroButton.backgroundImage,
        sidebarBackground: sidebarCard.backgroundColor,
        sidebarButtonImage: sidebarButton.backgroundImage,
      };
    });

    expect(layout.heroHeight).toBeLessThanOrEqual(190);
    expect(layout.avatarTop).toBeLessThan(layout.heroBottom);
    expect(layout.avatarBottom).toBeGreaterThan(layout.heroBottom);
    expect(layout.badgesParent).toContain('hero-identity');
    expect(layout.heroButtonImage).not.toBe('none');
    expect(layout.sidebarBackground).toBe('rgb(255, 255, 255)');
    expect(layout.sidebarButtonImage).toBe('none');
    await expect(page.locator('.sp-cta-card__name')).toHaveText('Contact & availability');
    await expect(page.locator('.sp-cta-card__title')).toHaveText('Plan with Alex Example');
    await expect(page.locator('.sp-contact-summary__row')).toHaveCount(2);
  });

  test('keeps uploaded-banner profiles at the full hero height', async ({ page }) => {
    await page.route('**/test-assets/supplier-banner.svg', route =>
      route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 400"><rect width="1200" height="400" fill="#0f3460"/></svg>',
      })
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openProfile(
      page,
      makeSupplier({ bannerUrl: '/test-assets/supplier-banner.svg', heroPreset: 'midnight' })
    );

    await expect(page.locator('html')).toHaveAttribute('data-sp-hero-mode', 'image');
    const hero = await page.locator('.hero-media').boundingBox();
    expect(hero.height).toBeGreaterThanOrEqual(280);
  });

  test('uses a readable large-screen content scale and reserves overlay clearance', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await openProfile(page, makeSupplier());

    const result = await page.evaluate(() => {
      document.getElementById('cookie-consent-banner')?.remove();
      document.body.classList.add('ef-pwa-banner-visible');
      const pageShell = document.querySelector('.sp-page');
      const description = document.querySelector('.sp-about__description');
      return {
        pageWidth: pageShell.getBoundingClientRect().width,
        bodyCopy: Number.parseFloat(getComputedStyle(description).fontSize),
        paddingBottom: Number.parseFloat(getComputedStyle(pageShell).paddingBottom),
      };
    });

    expect(result.pageWidth).toBeGreaterThanOrEqual(1300);
    expect(result.bodyCopy).toBeGreaterThanOrEqual(15);
    expect(result.paddingBottom).toBeGreaterThanOrEqual(180);
  });

  test('uses a wider commercial desktop composition with balanced highlights and reviews', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1720, height: 1100 });
    await openProfile(
      page,
      makeSupplier({
        heroPreset: 'midnight',
        highlights: [
          '500+ five-star reviews',
          'Hundreds of corporate events hosted',
          'Audiences of up to 1,400',
          'Live, virtual and hybrid experience',
          'Trusted by global organisations',
        ],
      })
    );

    await page.locator('#reviews-list').evaluate(list => {
      list.innerHTML = `
        <div class="reviews-empty">
          <div class="empty-icon">⭐</div>
          <h3 class="empty-title">No Event-Flow.co.uk reviews yet</h3>
          <p class="empty-message">Be the first to share your experience with this supplier on Event-Flow.co.uk.</p>
          <a class="reviews-empty__signin-cta" href="/auth">Sign in to write a review</a>
        </div>`;
    });
    await expect(page.locator('#reviews-widget .reviews-empty')).toBeVisible();

    const result = await page.evaluate(() => {
      const shell = document.querySelector('.sp-page').getBoundingClientRect();
      const hero = document.querySelector('.hero-media').getBoundingClientRect();
      const highlights = getComputedStyle(document.querySelector('.sp-highlights__grid'));
      const emptyReviews = document.querySelector('.reviews-empty').getBoundingClientRect();
      return {
        pageWidth: shell.width,
        heroHeight: hero.height,
        highlightColumns: highlights.gridTemplateColumns.split(' ').filter(Boolean).length,
        emptyReviewHeight: emptyReviews.height,
      };
    });

    expect(result.pageWidth).toBeGreaterThanOrEqual(1380);
    expect(result.heroHeight).toBeLessThanOrEqual(160);
    expect(result.highlightColumns).toBe(3);
    expect(result.emptyReviewHeight).toBeLessThanOrEqual(260);
  });
});
