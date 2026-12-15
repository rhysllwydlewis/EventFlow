'use strict';

const { renderSeoHtml } = require('../../services/publicListingSeo.service');

describe('public listing template cleanup', () => {
  test('removes the generic event JSON-LD placeholder before server metadata is injected', () => {
    const template = `<!doctype html><html><head>
      <title>Event details | Event-Flow.co.uk</title>
      <meta name="description" content="View public event details on Event-Flow.co.uk.">
      <link rel="canonical" href="https://event-flow.co.uk/events/">
      <script type="application/ld+json" id="event-jsonld">{"name":"Event-Flow.co.uk Public Event"}</script>
    </head><body><main id="event-panel"></main></body></html>`;
    const seo = {
      title: 'Cardiff Wedding Fair | Event-Flow.co.uk',
      description: 'Meet local wedding suppliers in Cardiff.',
      canonicalUrl: 'https://event-flow.co.uk/events/cardiff-wedding-fair-12345678',
      image: 'https://event-flow.co.uk/assets/images/eventflow-og-image.png?v=3',
      structuredData: {
        '@context': 'https://schema.org',
        '@type': 'Event',
        name: 'Cardiff Wedding Fair',
      },
    };

    const rendered = renderSeoHtml(template, 'event', 'pce_12345678', seo, true);

    expect(rendered).not.toContain('id="event-jsonld"');
    expect(rendered).not.toContain('Event-Flow.co.uk Public Event');
    expect(rendered).toContain('id="event-structured-data"');
    expect(rendered).toContain('<main id="event-panel"></main>');
  });
});
