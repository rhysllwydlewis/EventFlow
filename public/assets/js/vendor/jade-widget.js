(function (k) {
  'use strict';
  const S = 'jade-launcher-assets-style',
    z = 'jadeassist:widget-dismissed',
    q = 'jadeassist:widget-restored';
  class L {
    constructor(e, t, a) {
      ((this.decorating = !1), (this.root = e), (this.widget = t), (this.config = a));
    }
    start() {
      this.hasActiveDismissal() ? this.setVisible(!1) : (this.setVisible(!0), this.decorate());
      const e = this.root.shadowRoot;
      e &&
        ((this.observer = new MutationObserver(() => this.decorate())),
        this.observer.observe(e, { childList: !0, subtree: !0 }));
    }
    destroy() {
      var e;
      ((e = this.observer) == null || e.disconnect(), (this.observer = void 0));
    }
    hide(e = 'api') {
      (this.widget.close(),
        this.persistDismissal(),
        this.setVisible(!1),
        window.dispatchEvent(new CustomEvent(z, { detail: { source: e, timestamp: Date.now() } })));
    }
    show(e = 'api') {
      (this.clearDismissal(),
        this.setVisible(!0),
        this.decorate(),
        window.dispatchEvent(new CustomEvent(q, { detail: { source: e, timestamp: Date.now() } })));
    }
    isVisible() {
      return this.root.isConnected && !this.root.hidden;
    }
    isOpen() {
      var e;
      return !!((e = this.root.shadowRoot) != null && e.querySelector('.jade-chat-popup'));
    }
    decorate() {
      if (this.decorating || !this.isVisible()) return;
      const e = this.root.shadowRoot;
      if (e) {
        this.decorating = !0;
        try {
          (this.ensureStyles(e),
            this.decorateAvatar(e),
            this.decorateNotificationBadge(e),
            this.ensureDismissButton(e));
        } finally {
          this.decorating = !1;
        }
      }
    }
    ensureStyles(e) {
      if (e.getElementById(S)) return;
      const t = document.createElement('style');
      ((t.id = S),
        (t.textContent = `
      .jade-widget-container {
        overflow: visible !important;
      }

      .jade-avatar-button {
        border: 0 !important;
        background: transparent !important;
        box-shadow: none !important;
      }

      .jade-avatar-button:focus-visible {
        outline: 3px solid rgba(0, 178, 169, 0.55);
        outline-offset: 4px;
      }

      .jade-avatar-img {
        width: 100% !important;
        height: 100% !important;
        object-fit: contain !important;
      }

      .jade-avatar-badge {
        top: -10px !important;
        right: -10px !important;
        width: 30px !important;
        min-width: 30px !important;
        height: 30px !important;
        padding: 0 !important;
        border: 0 !important;
        border-radius: 50% !important;
        background: transparent !important;
        box-shadow: none !important;
        overflow: visible !important;
      }

      .jade-avatar-badge-asset {
        width: 100%;
        height: 100%;
        display: block;
        object-fit: contain;
        pointer-events: none;
      }

      .jade-launcher-dismiss {
        position: absolute;
        top: -10px;
        left: -10px;
        width: 30px;
        height: 30px;
        padding: 0;
        border: 0;
        border-radius: 50%;
        background: transparent;
        cursor: pointer;
        z-index: 4;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: transform 160ms ease, filter 160ms ease;
        -webkit-tap-highlight-color: transparent;
      }

      .jade-launcher-dismiss::before {
        content: '';
        position: absolute;
        width: 44px;
        height: 44px;
        border-radius: 50%;
      }

      .jade-launcher-dismiss:hover {
        transform: scale(1.08);
        filter: brightness(0.96);
      }

      .jade-launcher-dismiss:active {
        transform: scale(0.96);
      }

      .jade-launcher-dismiss:focus-visible {
        outline: 3px solid rgba(75, 85, 99, 0.5);
        outline-offset: 3px;
      }

      .jade-launcher-dismiss-asset {
        width: 100%;
        height: 100%;
        display: block;
        object-fit: contain;
        pointer-events: none;
      }

      .jade-launcher-dismiss-fallback {
        display: none;
        width: 22px;
        height: 22px;
        border-radius: 50%;
        align-items: center;
        justify-content: center;
        background: #9ca3af;
        color: #fff;
        font-size: 16px;
        line-height: 1;
        font-weight: 700;
        pointer-events: none;
      }

      @media (max-width: 480px) {
        .jade-avatar-badge,
        .jade-launcher-dismiss {
          width: 28px !important;
          min-width: 28px !important;
          height: 28px !important;
        }
      }
    `),
        e.appendChild(t));
    }
    decorateAvatar(e) {
      const t = e.querySelector('.jade-avatar-img');
      t && ((t.alt = `${this.config.assistantName} chat assistant`), (t.decoding = 'async'));
    }
    decorateNotificationBadge(e) {
      const t = e.querySelector('.jade-avatar-badge');
      if (!t || t.dataset.assetEnhanced === 'true') return;
      ((t.dataset.assetEnhanced = 'true'), (t.textContent = ''));
      const a = document.createElement('img');
      ((a.className = 'jade-avatar-badge-asset'),
        (a.src = this.config.notificationBadgeUrl),
        (a.alt = ''),
        a.setAttribute('aria-hidden', 'true'),
        (a.decoding = 'async'),
        a.addEventListener('error', () => {
          (a.remove(), (t.textContent = '1'));
        }),
        t.appendChild(a));
    }
    ensureDismissButton(e) {
      var o;
      if (!this.config.launcherDismissible) {
        (o = e.querySelector('.jade-launcher-dismiss')) == null || o.remove();
        return;
      }
      const t = e.querySelector('.jade-widget-container');
      if (!t || t.querySelector('.jade-launcher-dismiss')) return;
      const a = document.createElement('button');
      ((a.type = 'button'),
        (a.className = 'jade-launcher-dismiss'),
        a.setAttribute('aria-label', `Hide ${this.config.assistantName} chat assistant`),
        (a.title = `Hide ${this.config.assistantName}`));
      const n = document.createElement('img');
      ((n.className = 'jade-launcher-dismiss-asset'),
        (n.src = this.config.closeButtonUrl),
        (n.alt = ''),
        n.setAttribute('aria-hidden', 'true'),
        (n.decoding = 'async'));
      const i = document.createElement('span');
      ((i.className = 'jade-launcher-dismiss-fallback'),
        (i.textContent = '×'),
        i.setAttribute('aria-hidden', 'true'),
        n.addEventListener('error', () => {
          ((n.style.display = 'none'), (i.style.display = 'flex'));
        }),
        a.append(n, i),
        a.addEventListener('click', r => {
          (r.preventDefault(), r.stopPropagation(), this.hide('launcher-close-button'));
        }),
        t.appendChild(a));
    }
    hasActiveDismissal() {
      if (this.config.launcherDismissDurationMs <= 0) return !1;
      try {
        const e = localStorage.getItem(this.config.launcherDismissStorageKey);
        if (!e) return !1;
        const t = Number(e),
          a = Number.isFinite(t) && Date.now() - t < this.config.launcherDismissDurationMs;
        return (a || localStorage.removeItem(this.config.launcherDismissStorageKey), a);
      } catch {
        return !1;
      }
    }
    persistDismissal() {
      if (!(this.config.launcherDismissDurationMs <= 0))
        try {
          localStorage.setItem(this.config.launcherDismissStorageKey, String(Date.now()));
        } catch {}
    }
    clearDismissal() {
      try {
        localStorage.removeItem(this.config.launcherDismissStorageKey);
      } catch {}
    }
    setVisible(e) {
      ((this.root.hidden = !e),
        e
          ? this.root.removeAttribute('aria-hidden')
          : this.root.setAttribute('aria-hidden', 'true'));
    }
  }
  const x = 1e3,
    v = 'https://cdn.jsdelivr.net/gh/rhysllwydlewis/JadeAssist@main/packages/widget/assets',
    U = `${v}/jadeassist-agent.png`,
    B = `${v}/jadeassist-notification-badge.png`,
    _ = `${v}/jadeassist-close-button.png`,
    $ = {
      apiBaseUrl: '',
      authToken: '',
      assistantName: 'Jade',
      greetingText:
        "Hi! 👋 I'm Jade, your event planning assistant. Can I help you plan your next event?",
      greetingTooltipText: '👋 Hi! Need help planning your event?',
      avatarUrl: U,
      notificationBadgeUrl: B,
      closeButtonUrl: _,
      launcherDismissible: !0,
      launcherDismissStorageKey: 'jade-widget-launcher-dismissed-at',
      launcherDismissDurationMs: 30 * 24 * 60 * 60 * 1e3,
      primaryColor: '#0B8073',
      accentColor: '#13B6A2',
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
      showDelayMs: 1e3,
      offsetBottom: '80px',
      offsetRight: '24px',
      offsetLeft: '',
      offsetBottomMobile: '',
      offsetRightMobile: '',
      offsetLeftMobile: '',
      scale: 1,
      debug: !1,
      enableSpeechInput: !1,
      enableSpeechOutput: !1,
      speechLanguage: 'en-GB',
    },
    h = {
      STATE: 'jade-widget-state',
      MESSAGES: 'jade-widget-messages',
      CONVERSATION_ID: 'jade-widget-conversation-id',
      GREETING_DISMISSED: 'jade-widget-greeting-dismissed',
      SOUND_ENABLED: 'jade-widget-sound-enabled',
      SOUND_VOLUME: 'jade-widget-sound-volume',
    };
  class u {
    static saveState(e) {
      try {
        const a = { ...this.loadState(), ...e };
        localStorage.setItem(h.STATE, JSON.stringify(a));
      } catch (t) {
        console.warn('Failed to save widget state:', t);
      }
    }
    static loadState() {
      try {
        const e = localStorage.getItem(h.STATE);
        return e ? JSON.parse(e) : {};
      } catch (e) {
        return (console.warn('Failed to load widget state:', e), {});
      }
    }
    static saveMessages(e) {
      try {
        localStorage.setItem(h.MESSAGES, JSON.stringify(e));
      } catch (t) {
        console.warn('Failed to save messages:', t);
      }
    }
    static loadMessages() {
      try {
        const e = localStorage.getItem(h.MESSAGES);
        return e ? JSON.parse(e) : [];
      } catch (e) {
        return (console.warn('Failed to load messages:', e), []);
      }
    }
    static saveConversationId(e) {
      try {
        localStorage.setItem(h.CONVERSATION_ID, e);
      } catch (t) {
        console.warn('Failed to save conversation ID:', t);
      }
    }
    static loadConversationId() {
      try {
        return localStorage.getItem(h.CONVERSATION_ID);
      } catch (e) {
        return (console.warn('Failed to load conversation ID:', e), null);
      }
    }
    static clearAll() {
      try {
        (localStorage.removeItem(h.STATE),
          localStorage.removeItem(h.MESSAGES),
          localStorage.removeItem(h.CONVERSATION_ID),
          localStorage.removeItem(h.GREETING_DISMISSED));
      } catch (e) {
        console.warn('Failed to clear storage:', e);
      }
    }
    static isGreetingDismissed() {
      try {
        return localStorage.getItem(h.GREETING_DISMISSED) === 'true';
      } catch (e) {
        return (console.warn('Failed to check greeting dismissed state:', e), !1);
      }
    }
    static setGreetingDismissed() {
      try {
        localStorage.setItem(h.GREETING_DISMISSED, 'true');
      } catch (e) {
        console.warn('Failed to save greeting dismissed state:', e);
      }
    }
    static loadSoundEnabled() {
      try {
        const e = localStorage.getItem(h.SOUND_ENABLED);
        return e === null ? !1 : e === 'true';
      } catch (e) {
        return (console.warn('Failed to load sound enabled state:', e), !1);
      }
    }
    static saveSoundEnabled(e) {
      try {
        localStorage.setItem(h.SOUND_ENABLED, String(e));
      } catch (t) {
        console.warn('Failed to save sound enabled state:', t);
      }
    }
    static loadSoundVolume() {
      try {
        const e = localStorage.getItem(h.SOUND_VOLUME);
        if (e === null) return 0.5;
        const t = parseFloat(e);
        return isNaN(t) ? 0.5 : Math.min(1, Math.max(0, t));
      } catch (e) {
        return (console.warn('Failed to load sound volume:', e), 0.5);
      }
    }
    static saveSoundVolume(e) {
      try {
        localStorage.setItem(h.SOUND_VOLUME, String(e));
      } catch (t) {
        console.warn('Failed to save sound volume:', t);
      }
    }
  }
  const F = '£$€';
  function G(s) {
    const e = /\b(budget|spend|cost|afford|price)\b/.test(s),
      t = new RegExp(
        `(under\\s+|up to\\s+)?([${F}])?\\s?(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)\\s*(k|thousand|grand)?\\b`,
        'g'
      );
    let a;
    for (; (a = t.exec(s)) !== null;) {
      const [, n, i, o, r] = a,
        d = s.slice(a.index + a[0].length).trimStart();
      if (/^(guests?|people|attendees?|pax|adults|children|kids)\b/.test(d) || (!i && !r && !e))
        continue;
      let c = Number(o.replace(/,/g, ''));
      if (
        (r && (c *= 1e3),
        !Number.isFinite(c) || c < 100 || (!i && !r && c >= 1900 && c <= 2100 && !o.includes(',')))
      )
        continue;
      const g = `${i || '£'}${Math.round(c).toLocaleString('en-GB')}`;
      return { label: n ? `under ${g}` : g, value: c };
    }
  }
  function V(s) {
    const e = /\b(\d{1,3}(?:,\d{3})*|\d+)\s*(guests?|people|attendees?|pax)\b/.exec(s);
    if (e) {
      const t = Number(e[1].replace(/,/g, ''));
      return { label: String(t), value: t };
    }
    if (s.includes('under 30') || /\bintimate\b/.test(s)) return { label: '20–30' };
    if (s.includes('150+') || /\blarge\b/.test(s)) return { label: '150+' };
  }
  function H(s) {
    return /\b(no thanks|no thank you|nope,? thanks|no,? thanks|not right now,? thanks)\b/.test(s);
  }
  function w(s, e) {
    return e.some(t => new RegExp(`\\b${t}\\b`).test(s));
  }
  function T(s) {
    switch (s) {
      case 'corporate':
        return 'corporate event';
      case 'birthday':
        return 'birthday celebration';
      case void 0:
      case '':
        return 'event';
      default:
        return s;
    }
  }
  function y(s) {
    return `${/^[aeiou]/i.test(s) ? 'an' : 'a'} ${s}`;
  }
  function P(s) {
    return s === 'memorial'
      ? 'Flowers, music, order of service and memorial touches: 10–20%'
      : s === 'christening'
        ? 'Photography, cake and keepsakes: 10–20%'
        : 'Photography, entertainment or main experience: 10–20%';
  }
  function W(s) {
    const e = "I'm in degraded demo mode.";
    if (!s.eventType)
      return {
        content: `${e} To give you useful advice, what type of event are you planning?`,
        quickReplies: ['Wedding', 'Birthday Party', 'Corporate Event', 'Anniversary', 'Other'],
      };
    const t = T(s.eventType),
      a = [];
    (s.eventDate && a.push(s.eventDate),
      s.guestCount && a.push(`${s.guestCount} guests`),
      s.budget && a.push(`a budget of ${s.budget}`),
      s.location && a.push(`in ${s.location}`));
    const n = a.length ? `Got it — ${y(t)}, ${a.join(', ')}.` : `Lovely, ${y(t)}.`;
    return s.eventDate
      ? s.guestCount
        ? s.budget
          ? s.location
            ? {
                content: `${e} ${n} I have the basics, so what would you like help with next?`,
                quickReplies: [
                  'Find suppliers',
                  'Budget breakdown',
                  'Venue checklist',
                  'Planning timeline',
                ],
              }
            : {
                content: `${e} ${n} Which area of the UK is it in?`,
                quickReplies: ['London', 'South East', 'North West', 'Planning timeline'],
              }
          : {
              content: `${e} ${n} Do you have a rough budget in mind?`,
              quickReplies: ['£5,000', '£10,000', '£20,000', 'Planning timeline'],
            }
        : {
            content: `${e} ${n} Roughly how many guests are you expecting?`,
            quickReplies: ['30 guests', '80 guests', '150 guests', 'Planning timeline'],
          }
      : {
          content: `${e} ${n} When are you thinking of holding it?`,
          quickReplies: ['This year', 'Next year', 'Planning timeline'],
        };
  }
  const E =
    'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec';
  function J(s) {
    if (/\bthis year\b/.test(s)) return 'this year';
    if (/\bnext year\b/.test(s)) return 'next year';
    if (
      /\b(not sure|unsure|no date|don'?t know|tbc|undecided)\b.*\b(date|when|yet)\b|\b(date|when)\b.*\b(not sure|tbc|undecided)\b|\bnot sure yet\b/.test(
        s
      )
    )
      return 'date to be decided';
    const e = new RegExp(
      `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${E})\\b(?:\\s+(20\\d{2}))?`
    ).exec(s);
    if (e) return `${e[1]} ${e[2]}${e[3] ? ' ' + e[3] : ''}`;
    const t = /\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2}|\d{2})\b/.exec(s);
    if (t) return t[0];
    const a = new RegExp(`\\b(?:(next|in|this)\\s+)?(${E})(?:\\s+(20\\d{2}))?\\b`).exec(s);
    if (a && (!/^(may|mar)$/.test(a[2]) || a[1] || a[3]))
      return [a[1], a[2], a[3]].filter(Boolean).join(' ');
    const n =
      /\b(?:in|within)\s+(?:about\s+|around\s+)?(\d{1,2}|a|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+(weeks?|months?)\b/.exec(
        s
      );
    if (n) return n[0];
    const i =
      /\b(next month|next week|this (?:spring|summer|autumn|fall|winter|christmas)|(?:spring|summer|autumn|winter)\s+20\d{2}|christmas|easter|new year'?s? eve)\b/.exec(
        s
      );
    if (i) return i[0];
  }
  function M() {
    if (typeof window > 'u') return !1;
    const s = window.location.hostname.toLowerCase();
    return !['localhost', '127.0.0.1', '0.0.0.0'].includes(s) && !s.endsWith('.local');
  }
  function Y(s, e = 0.75) {
    return {
      mode: s,
      confidence: e,
      uiActions: s === 'degraded' ? [{ type: 'show_degraded_mode_banner' }] : [],
    };
  }
  class m extends Error {
    constructor(e, t, a) {
      (super(e), (this.name = 'ApiError'), (this.status = t), (this.code = a));
    }
  }
  function K(s) {
    const e = s instanceof m ? s.status : 0,
      t = s instanceof Error ? s.message : '';
    return e === 429 || (!e && (t.includes('429') || t.toLowerCase().includes('rate limit')))
      ? "I'm getting a lot of requests right now — please wait a moment and try again. ⏳"
      : e === 401 || e === 403 || (!e && (t.includes('401') || t.includes('403')))
        ? "I couldn't authenticate your request. Please refresh the page and try again."
        : e === 502 ||
            e === 503 ||
            e === 504 ||
            (!e && (t.includes('503') || t.includes('Failed to fetch')))
          ? "I'm having trouble connecting right now. Please check your connection and try again."
          : "I'm sorry, something went wrong. Please try again.";
  }
  const Q = 6e4;
  class C {
    constructor(e, t, a = Q) {
      ((this.demoState = {}),
        (this.timeoutMs = a),
        (this.baseUrl = e || ''),
        (this.authToken = t || ''),
        (this.demoMode = !e),
        this.demoMode &&
          M() &&
          console.warn(
            '[JadeAssist] apiBaseUrl is not configured on a production-like host. The widget will show explicit degraded guidance rather than silent demo-mode intelligence.'
          ));
    }
    async sendMessage(e, t) {
      var g, b, I, A, R, D, O, N;
      if (this.demoMode) return this.mockResponse(e);
      const a = { 'Content-Type': 'application/json' };
      this.authToken && (a.Authorization = `Bearer ${this.authToken}`);
      const n = new AbortController(),
        i = setTimeout(() => n.abort(), this.timeoutMs),
        o = () => new m('Request timed out', 504, 'TIMEOUT');
      let r, d;
      try {
        if (
          ((r = await fetch(`${this.baseUrl}/api/widget/chat`, {
            method: 'POST',
            headers: a,
            body: JSON.stringify({ message: e, conversationId: t, userId: 'anonymous' }),
            signal: n.signal,
          })),
          (d = await this.parseJsonResponse(r)),
          n.signal.aborted)
        )
          throw o();
      } catch (ie) {
        throw n.signal.aborted ? o() : ie;
      } finally {
        clearTimeout(i);
      }
      if (
        r.status === 421 &&
        ((g = d == null ? void 0 : d.error) == null ? void 0 : g.code) === 'WRONG_SERVICE'
      )
        throw new Error(
          'The JadeAssist widget is pointed at the widget/static Railway service instead of the backend API service. Update apiBaseUrl to the backend service domain.'
        );
      if (r.status === 429)
        throw new m(
          ((b = d == null ? void 0 : d.error) == null ? void 0 : b.message) ||
            '429: Rate limit exceeded. Please wait and try again.',
          429,
          (I = d == null ? void 0 : d.error) == null ? void 0 : I.code
        );
      if (r.status === 401 || r.status === 403)
        throw new m(
          ((A = d == null ? void 0 : d.error) == null ? void 0 : A.message) ||
            `${r.status}: Authentication failed.`,
          r.status,
          (R = d == null ? void 0 : d.error) == null ? void 0 : R.code
        );
      if (!r.ok)
        throw new m(
          ((D = d == null ? void 0 : d.error) == null ? void 0 : D.message) ||
            `API error: ${r.status}`,
          r.status,
          (O = d == null ? void 0 : d.error) == null ? void 0 : O.code
        );
      if (!(d != null && d.success) || !d.data)
        throw new Error(
          ((N = d == null ? void 0 : d.error) == null ? void 0 : N.message) || 'API request failed'
        );
      const c = d.data.assistantResponse
        ? {
            mode: d.data.assistantResponse.mode,
            confidence: d.data.assistantResponse.confidence,
            nextQuestion: d.data.assistantResponse.nextQuestion,
            uiActions: d.data.assistantResponse.uiActions,
            statePatch: d.data.assistantResponse.statePatch,
          }
        : void 0;
      return {
        conversationId: d.data.conversationId,
        conversation: d.data.conversation,
        searchResults: d.data.searchResults,
        message: {
          id: d.data.message.id,
          role: 'assistant',
          content: d.data.message.content,
          timestamp: Date.now(),
          quickReplies: d.data.suggestions,
          assistantMeta: c,
        },
      };
    }
    async parseJsonResponse(e) {
      if (!(e.headers.get('content-type') || '').includes('application/json')) return null;
      try {
        return await e.json();
      } catch (a) {
        return (console.warn('Failed to parse JadeAssist API response:', a), null);
      }
    }
    async mockResponse(e) {
      await new Promise(r => setTimeout(r, 700 + Math.random() * 400));
      const t = 'demo-' + Date.now(),
        a = e.toLowerCase();
      this.updateDemoState(a);
      const { content: n, quickReplies: i } = this.buildDemoResponse(a),
        o = M() ? 'Jade is not connected to the live planning service on this page. ' : '';
      return {
        conversationId: t,
        conversation: {
          eventType: this.demoState.eventType,
          guestCount: this.demoState.guestCountValue,
          budget: this.demoState.budgetValue,
          location: this.demoState.location,
          planningStage: this.demoState.eventType ? 'brief-building' : 'discovery',
          contextCompleteness:
            [
              this.demoState.eventType,
              this.demoState.budget,
              this.demoState.location,
              this.demoState.guestCount,
              this.demoState.eventDate,
            ].filter(Boolean).length * 20,
        },
        message: {
          id: 'msg-' + Date.now(),
          role: 'assistant',
          content: `${o}${n}`,
          timestamp: Date.now(),
          quickReplies: i,
          assistantMeta: Y('degraded', 0.45),
        },
      };
    }
    updateDemoState(e) {
      e.includes('wedding') || e.includes('civil partnership')
        ? (this.demoState.eventType = 'wedding')
        : e.includes('birthday')
          ? (this.demoState.eventType = 'birthday')
          : e.includes('corporate') ||
              e.includes('away day') ||
              e.includes('away-day') ||
              e.includes('work event')
            ? (this.demoState.eventType = 'corporate')
            : e.includes('conference') || e.includes('seminar')
              ? (this.demoState.eventType = 'conference')
              : /\b(funeral|wake|memorial)\b/.test(e)
                ? (this.demoState.eventType = 'memorial')
                : e.includes('christening')
                  ? (this.demoState.eventType = 'christening')
                  : e.includes('anniversary')
                    ? (this.demoState.eventType = 'anniversary')
                    : (e.includes('party') || e.includes('celebration')) &&
                      (this.demoState.eventType = 'party');
      const t = G(e);
      t && ((this.demoState.budget = t.label), (this.demoState.budgetValue = t.value));
      const a = V(e);
      (a && ((this.demoState.guestCount = a.label), (this.demoState.guestCountValue = a.value)),
        e.includes('london')
          ? (this.demoState.location = 'London')
          : e.includes('scotland') || e.includes('edinburgh') || e.includes('glasgow')
            ? (this.demoState.location = 'Scotland')
            : e.includes('south wales')
              ? (this.demoState.location = 'South Wales')
              : e.includes('north wales')
                ? (this.demoState.location = 'North Wales')
                : e.includes('wales') || e.includes('cardiff')
                  ? (this.demoState.location = 'Wales')
                  : e.includes('north west') || e.includes('manchester') || e.includes('liverpool')
                    ? (this.demoState.location = 'North West')
                    : e.includes('yorkshire') || e.includes('leeds') || e.includes('sheffield')
                      ? (this.demoState.location = 'Yorkshire')
                      : e.includes('south east') ||
                          e.includes('surrey') ||
                          e.includes('kent') ||
                          e.includes('sussex')
                        ? (this.demoState.location = 'South East')
                        : e.includes('midlands') || e.includes('birmingham')
                          ? (this.demoState.location = 'Midlands')
                          : (e.includes('south west') ||
                              e.includes('bristol') ||
                              e.includes('cornwall') ||
                              e.includes('devon')) &&
                            (this.demoState.location = 'South West'));
      const n = J(e);
      n && (this.demoState.eventDate = n);
    }
    buildDemoResponse(e) {
      const t = this.demoState;
      return ((e.includes('yes') && e.includes('please')) ||
        e === 'help' ||
        e === 'start' ||
        e === 'hi' ||
        e === 'hello' ||
        e === 'hey') &&
        !t.eventType
        ? {
            content:
              "I'm in degraded demo mode, but I can still help you capture the brief manually. What type of event are you organising? 🎉",
            quickReplies: ['Wedding', 'Birthday Party', 'Corporate Event', 'Anniversary', 'Other'],
          }
        : H(e)
          ? {
              content:
                "No problem — I'm here whenever you're ready. Feel free to come back any time! 😊",
            }
          : this.buildDetailedDemoResponse(e, t);
    }
    buildDetailedDemoResponse(e, t) {
      const a = T(t.eventType),
        n = y(a),
        i = t.location || 'your area';
      return w(e, ['venues?', 'suppliers?', 'search', 'recommend(?:ation)?s?'])
        ? {
            content: `I'm in degraded demo mode. In live mode I can search Event-Flow.co.uk suppliers and website sections. For now, here is the supplier approach I would use for ${n} in ${i}:

- Shortlist 3 options so you can compare like-for-like.
- Ask for full written quotes, not headline prices.
- Check insurance, cancellation terms, setup times and what is included.
- For venues, confirm capacity, access, curfew and wet-weather options.

In live mode, I would return actual supplier or website results from Event-Flow.co.uk where available.`,
            quickReplies: [
              'Budget breakdown',
              'Venue checklist',
              'Planning timeline',
              'Supplier questions',
            ],
          }
        : w(e, ['budget', 'cost', 'costs', 'price', 'prices'])
          ? {
              content: `I'm in degraded demo mode. For ${n} in ${i}, start with this practical budget split:

- Venue: 25–35%
- Food and drink: 30–40%
- ${P(t.eventType)}
- Styling, stationery and extras: 10–15%
- Contingency: keep 10% back

If you give me your guest count and rough budget, I can make the numbers more specific.`,
              quickReplies: ['Venue checklist', 'Planning timeline', 'Supplier questions'],
            }
          : w(e, ['timeline', 'schedule', 'when', 'plan', 'checklist'])
            ? {
                content: `I'm in degraded demo mode. A sensible ${a} planning order is:

- Confirm budget, guest count and location.
- Shortlist and secure the venue/date.
- Book key suppliers that affect availability.
- Confirm guest communication, timings and layout.
- In the final month, lock final numbers, balances and the day schedule.`,
                quickReplies: ['Find suppliers', 'Budget breakdown', 'Venue checklist'],
              }
            : W(t);
    }
  }
  class X {
    constructor() {
      ((this.generation = 0), (this.pending = !1));
    }
    get isPending() {
      return this.pending;
    }
    begin() {
      return this.pending ? null : ((this.pending = !0), (this.generation += 1), this.generation);
    }
    finish(e) {
      return !this.pending || e !== this.generation ? !1 : ((this.pending = !1), !0);
    }
    cancel() {
      ((this.pending = !1), (this.generation += 1));
    }
  }
  function Z(s, e, t, a, n, i, o, r, d, c) {
    return `
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    :host {
      all: initial;
      display: block;
      font-family: ${t};
      font-size: 14px;
      line-height: 1.5;
      color: #1f2937;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
      
      /* CSS Custom Properties for positioning - can be overridden by consumers */
      --jade-offset-bottom: ${a};
      --jade-offset-right: ${n};
      --jade-offset-left: ${i};
      --jade-scale: ${c};
      --jade-primary-color: ${s};
      --jade-accent-color: ${e};
    }

    .jade-widget-container {
      position: fixed;
      bottom: var(--jade-offset-bottom, ${a});
      ${i ? `left: var(--jade-offset-left, ${i});` : `right: var(--jade-offset-right, ${n});`}
      ${i ? 'right: auto;' : ''}
      z-index: 999999;
      transform: scale(var(--jade-scale, ${c}));
      transform-origin: ${i ? 'left' : 'right'} bottom;
    }

    /* Avatar Button */
    .jade-avatar-button {
      width: 72px;
      height: 72px;
      border-radius: 50%;
      background: linear-gradient(135deg, var(--jade-primary-color, ${s}) 0%, var(--jade-accent-color, ${e}) 100%);
      border: 3px solid white;
      cursor: pointer;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15), 0 4px 8px rgba(0, 0, 0, 0.1);
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
      transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
      animation: float 3s ease-in-out infinite;
      /* Larger tap target using pseudo-element */
      overflow: visible;
    }

    /* Larger invisible tap target for better mobile UX */
    .jade-avatar-button::before {
      content: '';
      position: absolute;
      top: -20px;
      left: -20px;
      right: -20px;
      bottom: -20px;
      border-radius: 50%;
      /* Ensures tap events are captured in the expanded area */
    }

    .jade-avatar-button:hover {
      transform: translateY(-4px) scale(1.05);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.2), 0 6px 12px rgba(0, 0, 0, 0.15);
    }

    .jade-avatar-button:active {
      transform: translateY(0) scale(0.98);
    }

    @keyframes float {
      0%, 100% {
        transform: translateY(0px);
      }
      50% {
        transform: translateY(-10px);
      }
    }

    .jade-avatar-icon {
      width: 100%;
      height: 100%;
      color: white;
      font-size: 32px;
      border-radius: 50%;
      object-fit: cover;
    }

    .jade-avatar-fallback {
      display: flex;
      align-items: center;
      justify-content: center;
      background: linear-gradient(135deg, ${s} 0%, ${e} 100%);
    }

    .jade-avatar-badge {
      position: absolute;
      top: -4px;
      right: -4px;
      min-width: 20px;
      height: 20px;
      padding: 0 6px;
      border-radius: 10px;
      background: #ef4444;
      border: 2px solid white;
      color: white;
      font-size: 11px;
      font-weight: 600;
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 1;
      animation: badgePulse 2s ease-in-out infinite;
    }

    @keyframes badgePulse {
      0%, 100% {
        transform: scale(1);
      }
      50% {
        transform: scale(1.1);
      }
    }

    /* Greeting Tooltip */
    .jade-greeting-tooltip {
      position: absolute;
      bottom: 84px;
      ${i ? 'left: 0;' : 'right: 0;'}
      background: white;
      padding: 18px 42px 18px 22px;
      border-radius: 16px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.15), 0 4px 12px rgba(0, 0, 0, 0.1);
      max-width: 300px;
      opacity: 0;
      transform: translateY(10px);
      animation: slideUp 0.4s cubic-bezier(0.4, 0, 0.2, 1) forwards;
      cursor: pointer;
      transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
      border: 1px solid rgba(0, 0, 0, 0.05);
    }

    .jade-greeting-tooltip:hover {
      transform: translateY(-4px);
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.2), 0 6px 16px rgba(0, 0, 0, 0.12);
    }

    @keyframes slideUp {
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    .jade-greeting-tooltip::after {
      content: '';
      position: absolute;
      bottom: -8px;
      ${i ? 'left: 24px;' : 'right: 24px;'}
      width: 16px;
      height: 16px;
      background: white;
      transform: rotate(45deg);
      box-shadow: 4px 4px 8px rgba(0, 0, 0, 0.08);
      border-right: 1px solid rgba(0, 0, 0, 0.05);
      border-bottom: 1px solid rgba(0, 0, 0, 0.05);
    }

    .jade-greeting-text {
      position: relative;
      z-index: 1;
      font-size: 15px;
      color: #374151;
      line-height: 1.6;
      font-weight: 500;
    }

    .jade-greeting-close {
      position: absolute;
      top: 4px;
      right: 4px;
      width: 32px;
      height: 32px;
      border: none;
      background: transparent;
      color: #9ca3af;
      cursor: pointer;
      padding: 0;
      z-index: 2;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 6px;
    }

    .jade-greeting-close:hover {
      color: #4b5563;
    }

    .jade-greeting-close:focus-visible {
      outline: 2px solid #9ca3af;
      outline-offset: 2px;
    }

    /* Chat Popup */
    .jade-chat-popup {
      position: absolute;
      bottom: 84px;
      ${i ? 'left: 0;' : 'right: 0;'}
      width: 400px;
      height: 600px;
      border-radius: 22px;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.18), 0 8px 24px rgba(0, 0, 0, 0.12);
      display: flex;
      flex-direction: column;
      opacity: 0;
      transform: translateY(20px) scale(0.95);
      animation: popupOpen 0.35s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
      border: 1px solid rgba(0, 0, 0, 0.06);
      /* overflow: visible so the settings menu panel is never clipped */
      overflow: visible;
    }

    /* Inner content wrapper — provides overflow clipping for rounded corners */
    .jade-chat-content {
      display: flex;
      flex-direction: column;
      flex: 1;
      overflow: hidden;
      border-radius: 22px;
      background: white;
      width: 100%;
      height: 100%;
    }

    @keyframes popupOpen {
      to {
        opacity: 1;
        transform: translateY(0) scale(1);
      }
    }

    /* Header */
    .jade-chat-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 20px 24px;
      background: linear-gradient(135deg, ${s} 0%, ${e} 100%);
      color: white;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
    }

    .jade-chat-header-left {
      display: flex;
      align-items: center;
      gap: 14px;
    }

    .jade-chat-avatar {
      width: 40px;
      height: 40px;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.25);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 22px;
      border: 2px solid rgba(255, 255, 255, 0.3);
    }

    .jade-chat-title {
      font-size: 17px;
      font-weight: 600;
      letter-spacing: -0.02em;
    }

    .jade-chat-status {
      font-size: 13px;
      opacity: 0.95;
      font-weight: 400;
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .jade-status-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #10b981;
      display: inline-block;
      animation: statusPulse 2s ease-in-out infinite;
    }

    @keyframes statusPulse {
      0%, 100% {
        opacity: 1;
      }
      50% {
        opacity: 0.6;
      }
    }

    .jade-chat-controls {
      display: flex;
      gap: 8px;
    }

    .jade-chat-minimize,
    .jade-chat-close {
      width: 32px;
      height: 32px;
      border: none;
      background: rgba(255, 255, 255, 0.2);
      border-radius: 8px;
      color: white;
      cursor: pointer;
      font-size: 20px;
      line-height: 1;
      transition: background 0.2s ease;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .jade-chat-minimize:hover,
    .jade-chat-close:hover {
      background: rgba(255, 255, 255, 0.3);
    }

    /* Menu button */
    .jade-menu-btn {
      width: 32px;
      height: 32px;
      border: none;
      background: rgba(255, 255, 255, 0.15);
      border-radius: 8px;
      color: white;
      cursor: pointer;
      transition: background 0.2s ease, box-shadow 0.2s ease;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .jade-menu-btn:hover {
      background: rgba(255, 255, 255, 0.28);
    }

    .jade-menu-btn--open {
      background: rgba(255, 255, 255, 0.3);
      box-shadow: inset 0 0 0 1.5px rgba(255,255,255,0.5);
    }

    .jade-menu-btn:focus-visible {
      outline: 2px solid rgba(255,255,255,0.85);
      outline-offset: 2px;
    }

    /* Settings menu panel */
    .jade-menu-panel {
      position: absolute;
      top: 68px;
      right: 14px;
      background: white;
      border: 1px solid rgba(0,0,0,0.09);
      border-radius: 14px;
      box-shadow: 0 12px 32px rgba(0,0,0,0.14), 0 3px 10px rgba(0,0,0,0.08);
      z-index: 30;
      min-width: 232px;
      padding: 6px 0;
      animation: jade-menu-enter 0.17s cubic-bezier(0.2, 0, 0, 1.2);
    }

    @keyframes jade-menu-enter {
      from { opacity: 0; transform: translateY(-8px) scale(0.96); }
      to   { opacity: 1; transform: translateY(0) scale(1); }
    }

    .jade-menu-item {
      display: flex;
      align-items: center;
      gap: 11px;
      width: 100%;
      padding: 11px 16px;
      background: none;
      border: none;
      font-size: 13.5px;
      font-family: inherit;
      color: #1f2937;
      cursor: pointer;
      text-align: left;
      transition: background 0.12s ease;
      line-height: 1.4;
    }

    .jade-menu-item svg {
      flex-shrink: 0;
      opacity: 0.65;
    }

    .jade-menu-item:hover {
      background: #f3f4f6;
    }

    .jade-menu-item:hover svg {
      opacity: 0.9;
    }

    .jade-menu-item:focus-visible {
      outline: none;
      background: #e5e7eb;
    }

    .jade-menu-item--danger {
      color: #dc2626;
    }

    .jade-menu-item--danger svg {
      opacity: 0.75;
    }

    .jade-menu-item--danger:hover {
      background: #fff1f1;
    }

    .jade-menu-item--disabled {
      opacity: 0.4;
      pointer-events: none;
    }

    .jade-menu-divider {
      height: 1px;
      background: rgba(0,0,0,0.07);
      margin: 5px 0;
    }

    /* Sound toggle row */
    .jade-menu-sound-row {
      justify-content: space-between;
      cursor: default;
      user-select: none;
    }

    .jade-menu-sound-row:hover {
      background: none;
    }

    .jade-menu-sound-label {
      display: flex;
      align-items: center;
      gap: 11px;
      color: #1f2937;
      font-size: 13.5px;
    }

    .jade-menu-sound-label svg {
      opacity: 0.65;
    }

    /* Toggle switch */
    .jade-sound-toggle {
      position: relative;
      width: 40px;
      height: 23px;
      background: #d1d5db;
      border: none;
      border-radius: 12px;
      cursor: pointer;
      transition: background 0.22s ease;
      flex-shrink: 0;
      padding: 0;
    }

    .jade-sound-toggle--on {
      background: ${s};
    }

    .jade-sound-toggle-knob {
      position: absolute;
      top: 3.5px;
      left: 3.5px;
      width: 16px;
      height: 16px;
      background: white;
      border-radius: 50%;
      transition: transform 0.22s cubic-bezier(0.34, 1.4, 0.64, 1);
      box-shadow: 0 1px 4px rgba(0,0,0,0.25);
      pointer-events: none;
    }

    .jade-sound-toggle--on .jade-sound-toggle-knob {
      transform: translateX(17px);
    }

    .jade-sound-toggle:focus-visible {
      outline: 2px solid ${s};
      outline-offset: 2px;
    }

    /* Volume row */
    .jade-menu-volume-row {
      gap: 10px;
      flex-wrap: nowrap;
      cursor: default;
      padding-top: 8px;
      padding-bottom: 10px;
    }

    .jade-menu-volume-row:hover {
      background: none;
    }

    .jade-volume-label {
      font-size: 12.5px;
      color: #6b7280;
      white-space: nowrap;
      flex-shrink: 0;
      user-select: none;
    }

    .jade-volume-slider {
      flex: 1;
      -webkit-appearance: none;
      appearance: none;
      height: 5px;
      background: #e5e7eb;
      border-radius: 3px;
      outline: none;
      cursor: pointer;
      min-width: 0;
    }

    .jade-volume-slider::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 15px;
      height: 15px;
      background: ${s};
      border-radius: 50%;
      cursor: pointer;
      box-shadow: 0 1px 4px rgba(0,0,0,0.25);
      transition: transform 0.12s ease;
    }

    .jade-volume-slider::-webkit-slider-thumb:hover {
      transform: scale(1.15);
    }

    .jade-volume-slider::-moz-range-thumb {
      width: 15px;
      height: 15px;
      background: ${s};
      border-radius: 50%;
      border: none;
      cursor: pointer;
      box-shadow: 0 1px 4px rgba(0,0,0,0.25);
    }

    .jade-volume-slider:disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }

    .jade-volume-value {
      font-size: 12px;
      color: #6b7280;
      white-space: nowrap;
      flex-shrink: 0;
      min-width: 30px;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }

    /* Clear chat confirmation modal */
    .jade-modal-overlay {
      position: absolute;
      inset: 0;
      background: rgba(17, 24, 39, 0.45);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 50;
      border-radius: 20px;
      animation: jade-overlay-enter 0.18s ease;
    }

    @keyframes jade-overlay-enter {
      from { opacity: 0; }
      to   { opacity: 1; }
    }

    .jade-modal {
      background: white;
      border-radius: 16px;
      padding: 22px 20px 18px;
      margin: 20px;
      box-shadow: 0 20px 48px rgba(0,0,0,0.22), 0 4px 12px rgba(0,0,0,0.12);
      max-width: 285px;
      width: 100%;
      animation: jade-modal-enter 0.2s cubic-bezier(0.34, 1.3, 0.64, 1);
    }

    @keyframes jade-modal-enter {
      from { opacity: 0; transform: scale(0.92) translateY(8px); }
      to   { opacity: 1; transform: scale(1) translateY(0); }
    }

    .jade-modal-title {
      font-size: 15.5px;
      font-weight: 700;
      color: #111827;
      margin-bottom: 8px;
    }

    .jade-modal-desc {
      font-size: 13px;
      color: #6b7280;
      line-height: 1.55;
      margin-bottom: 20px;
    }

    .jade-modal-actions {
      display: flex;
      gap: 8px;
      justify-content: flex-end;
    }

    .jade-modal-btn {
      padding: 8px 18px;
      border-radius: 9px;
      border: none;
      font-size: 13.5px;
      font-family: inherit;
      cursor: pointer;
      font-weight: 500;
      transition: all 0.15s ease;
    }

    .jade-modal-btn--cancel {
      background: #f3f4f6;
      color: #374151;
    }

    .jade-modal-btn--cancel:hover {
      background: #e5e7eb;
    }

    .jade-modal-btn--confirm {
      background: #dc2626;
      color: white;
      box-shadow: 0 2px 6px rgba(220,38,38,0.35);
    }

    .jade-modal-btn--confirm:hover {
      background: #b91c1c;
      box-shadow: 0 3px 8px rgba(185,28,28,0.4);
    }

    .jade-modal-btn:focus-visible {
      outline: 2px solid ${s};
      outline-offset: 2px;
    }

    /* Export success toast */
    .jade-toast {
      position: absolute;
      bottom: 76px;
      left: 50%;
      transform: translateX(-50%);
      background: #111827;
      color: white;
      font-size: 13px;
      font-weight: 500;
      padding: 9px 16px;
      border-radius: 24px;
      display: flex;
      align-items: center;
      gap: 8px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.2);
      z-index: 40;
      white-space: nowrap;
      animation: jade-toast-enter 0.25s cubic-bezier(0.34, 1.3, 0.64, 1);
      pointer-events: none;
    }

    @keyframes jade-toast-enter {
      from { opacity: 0; transform: translateX(-50%) translateY(10px); }
      to   { opacity: 1; transform: translateX(-50%) translateY(0); }
    }


    .jade-chat-messages {
      flex: 1;
      overflow-y: auto;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
      background: #f8f9fb;
    }

    .jade-chat-messages::-webkit-scrollbar {
      width: 6px;
    }

    .jade-chat-messages::-webkit-scrollbar-track {
      background: transparent;
    }

    .jade-chat-messages::-webkit-scrollbar-thumb {
      background: #d1d5db;
      border-radius: 3px;
    }

    .jade-message {
      display: flex;
      gap: 8px;
      animation: messageSlide 0.3s ease;
    }

    @keyframes messageSlide {
      from {
        opacity: 0;
        transform: translateY(10px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    .jade-message-user {
      flex-direction: row-reverse;
    }

    .jade-message-avatar {
      width: 32px;
      height: 32px;
      border-radius: 50%;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
    }

    .jade-message-avatar.assistant {
      background: linear-gradient(135deg, ${s} 0%, ${e} 100%);
      color: white;
      overflow: hidden;
    }

    .jade-msg-avatar-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      border-radius: 50%;
    }

    .jade-message-avatar.user {
      background: #e5e7eb;
      color: #6b7280;
    }

    .jade-message-content {
      max-width: 70%;
    }

    .jade-message-bubble {
      padding: 10px 16px;
      border-radius: 18px;
      word-wrap: break-word;
      word-break: break-word;
      overflow-wrap: break-word;
      line-height: 1.55;
      font-size: 14px;
    }

    .jade-message-assistant .jade-message-bubble {
      background: white;
      color: #1f2937;
      border-bottom-left-radius: 4px;
      box-shadow: 0 1px 4px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04);
    }

    .jade-message-user .jade-message-bubble {
      background: linear-gradient(135deg, ${s} 0%, ${e} 100%);
      color: white;
      border-bottom-right-radius: 4px;
      box-shadow: 0 2px 8px rgba(0,0,0,0.15);
    }

    .jade-message-time {
      font-size: 11px;
      color: #9ca3af;
      margin-top: 5px;
      padding: 0 4px;
    }

    /* Markdown rendering styles */
    .jade-md-list {
      margin: .35em 0 .35em 1.25em;
      padding: 0;
      line-height: 1.65;
    }

    .jade-md-list li {
      margin-bottom: .2em;
    }

    .jade-inline-code {
      background: rgba(0,0,0,.07);
      padding: 2px 5px;
      border-radius: 4px;
      font-size: .88em;
      font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
      letter-spacing: -.01em;
    }


    /* Search result cards */
    .jade-search-cards {
      display: grid;
      gap: 8px;
      margin-top: 8px;
    }

    .jade-search-card {
      display: block;
      padding: 10px 12px;
      border: 1px solid rgba(11, 128, 115, 0.18);
      border-radius: 12px;
      background: #f8fffd;
      color: #1f2937;
      text-decoration: none;
      transition: border-color .2s ease, box-shadow .2s ease, transform .2s ease;
    }

    .jade-search-card:hover {
      border-color: ${s};
      box-shadow: 0 4px 12px rgba(11, 128, 115, 0.14);
      transform: translateY(-1px);
    }

    .jade-search-card-title {
      display: block;
      font-weight: 700;
      font-size: 13px;
      color: #0f766e;
      margin-bottom: 3px;
    }

    .jade-search-card-meta {
      display: block;
      font-size: 11px;
      color: #6b7280;
      margin-bottom: 5px;
    }

    .jade-search-card-description {
      display: block;
      font-size: 12px;
      line-height: 1.4;
      color: #374151;
    }

    .jade-search-card-cta {
      display: inline-block;
      margin-top: 7px;
      font-size: 11.5px;
      font-weight: 700;
      color: ${s};
    }

    /* Quick Replies */
    .jade-quick-replies {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 8px;
    }

    .jade-quick-reply-btn {
      padding: 7px 14px;
      border: 1.5px solid ${s};
      background: white;
      color: ${s};
      border-radius: 20px;
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
      white-space: nowrap;
      letter-spacing: 0.01em;
    }

    .jade-quick-reply-btn:hover {
      background: ${s};
      color: white;
      transform: translateY(-1px);
      box-shadow: 0 3px 8px rgba(0,0,0,0.15);
    }

    .jade-quick-reply-btn:active {
      transform: translateY(0);
    }

    /* Input Area */
    .jade-chat-input-area {
      padding: 14px 18px 16px;
      background: white;
      border-top: 1px solid rgba(0,0,0,0.06);
      border-radius: 0 0 20px 20px;
    }

    .jade-chat-input-wrapper {
      display: flex;
      gap: 8px;
      align-items: flex-end;
    }

    .jade-chat-input {
      flex: 1;
      padding: 10px 16px;
      border: 1.5px solid #e5e7eb;
      border-radius: 22px;
      font-size: 14px;
      font-family: inherit;
      outline: none;
      resize: none;
      max-height: 100px;
      min-height: 40px;
      background: #f9fafb;
      transition: border-color 0.2s ease, background 0.2s ease, box-shadow 0.2s ease;
      color: #1f2937;
      line-height: 1.5;
    }

    .jade-chat-input:focus {
      border-color: ${s};
      background: white;
      box-shadow: 0 0 0 3px rgba(0, 178, 169, 0.12);
    }

    .jade-chat-input::placeholder {
      color: #9ca3af;
    }

    .jade-char-count {
      font-size: 11px;
      color: #9ca3af;
      text-align: right;
      margin-top: 4px;
      height: 16px;
      opacity: 0;
      transition: opacity 0.2s ease;
    }

    .jade-char-count-visible {
      opacity: 1;
    }

    .jade-chat-send-btn {
      width: 40px;
      height: 40px;
      border: none;
      background: linear-gradient(135deg, ${s} 0%, ${e} 100%);
      color: white;
      border-radius: 50%;
      cursor: pointer;
      font-size: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
      box-shadow: 0 2px 8px rgba(0,0,0,0.2);
    }

    .jade-chat-send-btn:hover:not([aria-disabled="true"]) {
      transform: scale(1.08);
      box-shadow: 0 4px 12px rgba(0,0,0,0.25);
    }

    .jade-chat-send-btn:active:not([aria-disabled="true"]) {
      transform: scale(0.96);
    }

    .jade-chat-send-btn[aria-disabled="true"] {
      opacity: 0.4;
      cursor: not-allowed;
      box-shadow: none;
    }

    .jade-quick-reply-btn[aria-disabled="true"] {
      opacity: 0.4;
      cursor: not-allowed;
    }

    /* Loading indicator */
    .jade-typing-indicator {
      display: flex;
      gap: 4px;
      padding: 10px 14px;
    }

    .jade-typing-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #9ca3af;
      animation: typing 1.4s infinite;
    }

    .jade-typing-dot:nth-child(2) {
      animation-delay: 0.2s;
    }

    .jade-typing-dot:nth-child(3) {
      animation-delay: 0.4s;
    }

    @keyframes typing {
      0%, 60%, 100% {
        transform: translateY(0);
        opacity: 0.7;
      }
      30% {
        transform: translateY(-10px);
        opacity: 1;
      }
    }

    /* Responsive */
    @media (max-width: 480px) {
      :host {
        /* Mobile-specific CSS custom properties */
        --jade-offset-bottom: ${o || a};
        --jade-offset-right: ${r || (n === '24px' ? '16px' : n)};
        --jade-offset-left: ${d || (i && i === '24px' ? '16px' : i)};
      }
      
      .jade-widget-container {
        bottom: var(--jade-offset-bottom);
        ${i ? 'left: var(--jade-offset-left);' : 'right: var(--jade-offset-right);'}
        ${i ? 'right: auto;' : ''}
      }

      .jade-chat-popup {
        width: calc(100vw - 32px);
        /* Fallback for browsers without dvh or min() support */
        max-height: 600px;
        /* Fallback for browsers without dvh support */
        height: min(600px, calc(100vh - 120px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)));
        /* Modern browsers with dvh support - prevents cut-off on mobile */
        height: min(600px, calc(100dvh - 120px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)));
      }

      .jade-chat-content {
        border-radius: 22px;
      }

      .jade-greeting-tooltip {
        max-width: calc(100vw - 120px);
      }
    }

    /* Hidden utility */
    .jade-hidden {
      display: none !important;
    }
  `;
  }
  const ee =
    '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><line x1="1" y1="1" x2="9" y2="9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="9" y1="1" x2="1" y2="9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  class te {
    constructor(e = {}) {
      ((this.isMenuOpen = !1),
        (this.showClearConfirm = !1),
        (this.showExportToast = !1),
        (this.requests = new X()),
        (this.draft = ''),
        (this.config = { ...$, ...e }),
        (this.apiClient = new C(this.config.apiBaseUrl, this.config.authToken)),
        this.config.debug &&
          (console.log('[JadeWidget] Initializing with config:', this.config),
          console.log('[JadeWidget] Avatar URL:', this.config.avatarUrl)));
      try {
        (localStorage.setItem('__jade_test__', '1'), localStorage.removeItem('__jade_test__'));
      } catch {
        console.warn(
          '[JadeWidget] localStorage is unavailable – chat history, sound settings and session state will not be persisted across page loads.'
        );
      }
      ((this.escapeKeyHandler = i => {
        i.key === 'Escape' &&
          (this.showClearConfirm
            ? ((this.showClearConfirm = !1), this.render())
            : this.isMenuOpen
              ? ((this.isMenuOpen = !1), this.render())
              : this.state.isOpen && this.closeChat());
      }),
        (this.soundEnabled = u.loadSoundEnabled()),
        (this.soundVolume = u.loadSoundVolume()));
      const t = u.loadState(),
        a = u.loadMessages(),
        n = u.loadConversationId();
      ((this.state = {
        isOpen: t.isOpen || !1,
        isMinimized: t.isMinimized || !1,
        showGreeting: !1,
        conversationId: n || void 0,
        messages: a.length > 0 ? a : this.getInitialMessages(),
      }),
        (this.container = document.createElement('div')),
        (this.container.className = 'jade-widget-root'),
        (this.shadowRoot = this.container.attachShadow({ mode: 'open' })),
        this.render(),
        this.attachEventListeners());
    }
    getInitialMessages() {
      return [
        {
          id: 'initial',
          role: 'assistant',
          content: this.config.greetingText,
          timestamp: Date.now(),
          quickReplies: ['Yes, please', 'No, thanks'],
        },
      ];
    }
    render() {
      var r;
      const e = Z(
          this.config.primaryColor,
          this.config.accentColor,
          this.config.fontFamily,
          this.config.offsetBottom,
          this.config.offsetRight,
          this.config.offsetLeft,
          this.config.offsetBottomMobile,
          this.config.offsetRightMobile,
          this.config.offsetLeftMobile,
          this.config.scale
        ),
        t = this.shadowRoot.querySelector(':focus'),
        a = (t == null ? void 0 : t.hasAttribute('data-input')) ?? !1,
        n = t == null ? void 0 : t.getAttribute('data-action'),
        i = a ? [t.selectionStart, t.selectionEnd] : void 0;
      this.shadowRoot.innerHTML = `
      <style>${e}</style>
      <div class="jade-widget-container">
        ${this.renderAvatar()}
        ${this.state.showGreeting && !this.state.isOpen ? this.renderGreeting() : ''}
        ${this.state.isOpen ? this.renderChatPopup() : ''}
      </div>
    `;
      const o = this.shadowRoot.querySelector('[data-input]');
      (o && this.draft && ((o.value = this.draft), this.fitInput(o)),
        o && i && (o.focus({ preventScroll: !0 }), o.setSelectionRange(i[0], i[1])),
        n &&
          n !== 'quick-reply' &&
          ((r = this.shadowRoot.querySelector(
            `button[data-action="${n}"], input[data-action="${n}"]`
          )) == null ||
            r.focus({ preventScroll: !0 })),
        this.requests.isPending && this.showTypingIndicator());
    }
    renderAvatar() {
      const e = this.config.avatarUrl
          ? `<img src="${this.escapeHtml(this.config.avatarUrl)}" alt="Chat Assistant" class="jade-avatar-icon jade-avatar-img" />
         <span class="jade-avatar-icon jade-avatar-fallback" style="display:none;">💬</span>`
          : '<span class="jade-avatar-icon">💬</span>',
        t =
          this.state.showGreeting && !this.state.isOpen
            ? '<span class="jade-avatar-badge" aria-label="1 new notification">1</span>'
            : '';
      return `
      <button class="jade-avatar-button" aria-label="Toggle chat" data-action="toggle-chat">
        ${e}
        ${t}
      </button>
    `;
    }
    renderGreeting() {
      return this.config.greetingTooltipText
        ? `
      <div class="jade-greeting-tooltip" data-action="open-chat" role="tooltip" aria-live="polite">
        <button class="jade-greeting-close" aria-label="Dismiss greeting" data-action="close-greeting">${ee}</button>
        <div class="jade-greeting-text">${this.escapeHtml(this.config.greetingTooltipText)}</div>
      </div>
    `
        : '';
    }
    renderChatPopup() {
      return `
      <div class="jade-chat-popup" role="dialog" aria-label="Chat">
        <div class="jade-chat-content">
          ${this.renderHeader()}
          ${this.renderMessages()}
          ${this.renderInputArea()}
          ${this.showClearConfirm ? this.renderClearConfirmModal() : ''}
          ${this.showExportToast ? this.renderExportToast() : ''}
        </div>
        ${this.isMenuOpen ? this.renderMenu() : ''}
      </div>
    `;
    }
    renderHeader() {
      const e = `jade-menu-btn${this.isMenuOpen ? ' jade-menu-btn--open' : ''}`;
      return `
      <div class="jade-chat-header">
        <div class="jade-chat-header-left">
          <div class="jade-chat-avatar">
            ${this.config.avatarUrl ? `<img src="${this.escapeHtml(this.config.avatarUrl)}" alt="${this.escapeHtml(this.config.assistantName)}" class="jade-header-avatar-img" style="width:100%;height:100%;border-radius:50%;object-fit:cover;" />` : '💬'}
          </div>
          <div>
            <div class="jade-chat-title">${this.escapeHtml(this.config.assistantName)}</div>
            <div class="jade-chat-status"><span class="jade-status-dot"></span>Online</div>
          </div>
        </div>
        <div class="jade-chat-controls">
          <button class="${e}" aria-label="${this.isMenuOpen ? 'Close menu' : 'Open menu'}" aria-haspopup="true" aria-expanded="${this.isMenuOpen}" data-action="toggle-menu" title="Menu">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <circle cx="8" cy="3" r="1.5" fill="currentColor"/>
              <circle cx="8" cy="8" r="1.5" fill="currentColor"/>
              <circle cx="8" cy="13" r="1.5" fill="currentColor"/>
            </svg>
          </button>
          <button class="jade-chat-minimize" aria-label="Minimize chat" data-action="minimize-chat" title="Minimize">−</button>
          <button class="jade-chat-close" aria-label="Close chat" data-action="close-chat" title="Close">×</button>
        </div>
      </div>
    `;
    }
    renderMenu() {
      const e = Math.round(this.soundVolume * 100);
      return `
      <div class="jade-menu-panel" role="menu" aria-label="Chat options">
        <button class="jade-menu-item" data-action="export-chat" role="menuitem">
          <svg width="15" height="15" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <path d="M7.5 1v9M4 7l3.5 3.5L11 7M2 12h11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          Export chat
        </button>
        <div class="jade-menu-divider" role="separator"></div>
        <div class="jade-menu-item jade-menu-sound-row">
          <span class="jade-menu-sound-label">
            <svg width="15" height="15" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <path d="M3 5.5H1.5a.5.5 0 0 0-.5.5v3a.5.5 0 0 0 .5.5H3l3 3V2.5L3 5.5z" fill="currentColor"/>
              <path d="M9.5 5.5c.83.83.83 2.17 0 3M11.5 3.5c1.66 1.66 1.66 4.34 0 6" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
            </svg>
            Sounds
          </span>
          <button
            class="jade-sound-toggle ${this.soundEnabled ? 'jade-sound-toggle--on' : ''}"
            data-action="toggle-sound"
            aria-label="${this.soundEnabled ? 'Disable sounds' : 'Enable sounds'}"
            aria-pressed="${this.soundEnabled}"
            title="${this.soundEnabled ? 'Sounds on' : 'Sounds off'}"
          >
            <span class="jade-sound-toggle-knob"></span>
          </button>
        </div>
        <div class="jade-menu-item jade-menu-volume-row ${this.soundEnabled ? '' : 'jade-menu-item--disabled'}">
          <label class="jade-volume-label" for="jade-volume-slider">Volume</label>
          <input
            type="range"
            id="jade-volume-slider"
            class="jade-volume-slider"
            min="0"
            max="100"
            value="${e}"
            aria-label="Notification volume"
            data-action="volume-change"
            ${this.soundEnabled ? '' : 'disabled'}
          />
          <span class="jade-volume-value">${e}%</span>
        </div>
        <div class="jade-menu-divider" role="separator"></div>
        <button class="jade-menu-item jade-menu-item--danger" data-action="show-clear-confirm" role="menuitem">
          <svg width="15" height="15" viewBox="0 0 15 15" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <path d="M3 3.5h9M5.5 3.5V2h4v1.5M6 6v5M9 6v5M3.5 3.5l.75 9h7.5l.75-9" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          Clear chat
        </button>
      </div>
    `;
    }
    renderClearConfirmModal() {
      return `
      <div class="jade-modal-overlay" data-action="cancel-clear-chat" role="presentation">
        <div class="jade-modal" data-action="modal-stop" role="alertdialog" aria-modal="true" aria-labelledby="jade-modal-title" aria-describedby="jade-modal-desc">
          <p class="jade-modal-title" id="jade-modal-title">Clear conversation?</p>
          <p class="jade-modal-desc" id="jade-modal-desc">This will delete all messages and reset the chat. This action cannot be undone.</p>
          <div class="jade-modal-actions">
            <button class="jade-modal-btn jade-modal-btn--cancel" data-action="cancel-clear-chat">Cancel</button>
            <button class="jade-modal-btn jade-modal-btn--confirm" data-action="confirm-clear-chat">Clear chat</button>
          </div>
        </div>
      </div>
    `;
    }
    renderExportToast() {
      return `
      <div class="jade-toast" role="status" aria-live="polite">
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <path d="M2 7.5l3 3 7-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        Chat exported successfully
      </div>
    `;
    }
    renderMessages() {
      return `
      <div class="jade-chat-messages" data-messages-container>
        ${this.state.messages.map(t => this.renderMessage(t)).join('')}
      </div>
    `;
    }
    renderMessage(e) {
      const t = e.role === 'user',
        a = new Date(e.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        n =
          !t && e.quickReplies
            ? `
      <div class="jade-quick-replies">
        ${e.quickReplies.map(d => `<button class="jade-quick-reply-btn" data-action="quick-reply" data-reply="${this.escapeHtml(d)}" aria-disabled="${this.requests.isPending}">${this.escapeHtml(d)}</button>`).join('')}
      </div>
    `
            : '',
        i =
          !t && e.searchResults && e.searchResults.length > 0
            ? this.renderSearchResultCards(e.searchResults)
            : '',
        o = t ? this.escapeHtml(e.content) : this.renderMarkdown(e.content),
        r = t
          ? '👤'
          : this.config.avatarUrl
            ? `<img src="${this.escapeHtml(this.config.avatarUrl)}" alt="${this.escapeHtml(this.config.assistantName)}" class="jade-msg-avatar-img" />`
            : '💬';
      return `
      <div class="jade-message jade-message-${e.role}" data-message-id="${e.id}">
        <div class="jade-message-avatar ${e.role}">
          ${r}
        </div>
        <div class="jade-message-content">
          <div class="jade-message-bubble">${o}</div>
          ${i}
          <div class="jade-message-time">${a}</div>
          ${n}
        </div>
      </div>
    `;
    }
    renderSearchResultCards(e) {
      const t = e
        .filter(a => a.url)
        .slice(0, 4)
        .map(a => {
          const n = this.searchSourceLabel(a.source),
            i = [a.location, a.category, n].filter(Boolean).join(' • ');
          return `
          <a class="jade-search-card" href="${this.escapeHtml(a.url ?? '#')}" target="_blank" rel="noopener noreferrer">
            <span class="jade-search-card-title">${this.escapeHtml(a.title)}</span>
            ${i ? `<span class="jade-search-card-meta">${this.escapeHtml(i)}</span>` : ''}
            <span class="jade-search-card-description">${this.escapeHtml(a.description)}</span>
            <span class="jade-search-card-cta">${['online-search', 'google-places', 'serpapi-maps', 'brave-search'].includes(a.source) ? 'Open result' : 'View profile'}</span>
          </a>
        `;
        })
        .join('');
      return t ? `<div class="jade-search-cards">${t}</div>` : '';
    }
    searchSourceLabel(e) {
      switch (e) {
        case 'local-db':
          return 'Event-Flow.co.uk profile';
        case 'eventflow-catalog':
          return 'Event-Flow.co.uk catalog';
        case 'google-places':
          return 'Google Places';
        case 'serpapi-maps':
          return 'Google Maps';
        case 'brave-search':
          return 'Web search';
        case 'online-search':
          return 'Online fallback';
        default:
          return 'Event-Flow.co.uk';
      }
    }
    renderMarkdown(e) {
      const n = this.escapeHtml(e)
          .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
          .replace(/\*([^*\n]+?)\*/g, (d, c) => `<em>${c}</em>`)
          .replace(/`([^`\n]+?)`/g, '<code class="jade-inline-code">$1</code>').split(`
`),
        i = [];
      let o = !1,
        r = null;
      for (let d = 0; d < n.length; d++) {
        const c = n[d],
          g = /^[-*•]\s+(.*)/.exec(c),
          b = /^\d+\.\s+(.*)/.exec(c);
        g
          ? ((!o || r !== 'ul') &&
              (o && i.push(r === 'ol' ? '</ol>' : '</ul>'),
              i.push('<ul class="jade-md-list">'),
              (o = !0),
              (r = 'ul')),
            i.push(`<li>${g[1]}</li>`))
          : b
            ? ((!o || r !== 'ol') &&
                (o && i.push(r === 'ul' ? '</ul>' : '</ol>'),
                i.push('<ol class="jade-md-list">'),
                (o = !0),
                (r = 'ol')),
              i.push(`<li>${b[1]}</li>`))
            : (o && (i.push(r === 'ol' ? '</ol>' : '</ul>'), (o = !1), (r = null)),
              c.trim() === '' ? i.push('<br>') : i.push(c));
      }
      return (
        o && i.push(r === 'ol' ? '</ol>' : '</ul>'),
        i.join(`
`)
      );
    }
    renderInputArea() {
      return `
      <div class="jade-chat-input-area">
        <div class="jade-chat-input-wrapper">
          <textarea 
            class="jade-chat-input" 
            placeholder="Type your message..."
            rows="1"
            aria-label="Message input"
            maxlength="${x}"
            data-input
          ></textarea>
          <button class="jade-chat-send-btn" aria-label="Send message" data-action="send" title="Send" aria-disabled="${this.requests.isPending}">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M15 1L7 9M15 1L10 15L7 9M15 1L1 6L7 9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </button>
        </div>
        <div class="jade-char-count" aria-live="polite" aria-atomic="true"></div>
      </div>
    `;
    }
    attachEventListeners() {
      (this.shadowRoot.addEventListener('click', a => {
        const i = a.target.closest('[data-action]'),
          o = i == null ? void 0 : i.getAttribute('data-action');
        if (
          (this.config.debug && o && console.log('[JadeWidget] Menu action dispatched:', o),
          o === 'toggle-chat')
        )
          this.toggleChat();
        else if (o === 'open-chat') this.openChat();
        else if (o === 'close-chat') this.closeChat();
        else if (o === 'minimize-chat') this.minimizeChat();
        else if (o === 'close-greeting') (a.stopPropagation(), this.closeGreeting());
        else if (o === 'send') this.handleSend();
        else if (o === 'quick-reply') {
          const r = i == null ? void 0 : i.getAttribute('data-reply');
          r && this.handleQuickReply(r);
        } else if (o === 'toggle-menu')
          (a.stopPropagation(),
            (this.isMenuOpen = !this.isMenuOpen),
            this.render(),
            this.isMenuOpen &&
              setTimeout(() => {
                const r = this.shadowRoot.querySelector('.jade-menu-panel [role="menuitem"]');
                r == null || r.focus();
              }, 50));
        else if (o === 'export-chat') ((this.isMenuOpen = !1), this.render(), this.exportChat());
        else if (o === 'toggle-sound')
          (a.stopPropagation(),
            (this.soundEnabled = !this.soundEnabled),
            u.saveSoundEnabled(this.soundEnabled),
            this.soundEnabled && this.unlockAudioContext(),
            this.render());
        else if (o === 'show-clear-confirm')
          ((this.isMenuOpen = !1),
            (this.showClearConfirm = !0),
            this.render(),
            setTimeout(() => {
              const r = this.shadowRoot.querySelector('.jade-modal-btn--cancel');
              r == null || r.focus();
            }, 50));
        else if (o === 'cancel-clear-chat') ((this.showClearConfirm = !1), this.render());
        else if (o === 'confirm-clear-chat')
          ((this.showClearConfirm = !1), this.performClearChat());
        else if (o === 'modal-stop') {
          a.stopPropagation();
          return;
        }
        this.isMenuOpen &&
          o !== 'toggle-menu' &&
          !(i != null && i.closest('.jade-menu-panel')) &&
          ((this.isMenuOpen = !1), this.render());
      }),
        this.shadowRoot.addEventListener('keydown', a => {
          const n = a,
            i = a.target;
          (i.hasAttribute('data-input') &&
            n.key === 'Enter' &&
            !n.shiftKey &&
            (a.preventDefault(), this.handleSend()),
            i.classList.contains('jade-menu-btn') &&
              (n.key === 'Enter' || n.key === ' ') &&
              (a.preventDefault(),
              (this.isMenuOpen = !this.isMenuOpen),
              this.render(),
              this.isMenuOpen &&
                setTimeout(() => {
                  const o = this.shadowRoot.querySelector('.jade-menu-panel [role="menuitem"]');
                  o == null || o.focus();
                }, 50)));
        }),
        this.shadowRoot.addEventListener('input', a => {
          const n = a.target;
          if (n.hasAttribute('data-input')) {
            const i = n;
            ((this.draft = i.value), this.fitInput(i));
          } else if (n.getAttribute('data-action') === 'volume-change') {
            const o = parseInt(n.value, 10) / 100;
            ((this.soundVolume = o), u.saveSoundVolume(o));
            const r = this.shadowRoot.querySelector('.jade-volume-value');
            r && (r.textContent = `${Math.round(o * 100)}%`);
          }
        }),
        document.addEventListener('keydown', this.escapeKeyHandler));
      const e = this.shadowRoot.querySelector('.jade-avatar-img');
      e &&
        (e.addEventListener('error', () => {
          (this.config.debug &&
            console.error('[JadeWidget] Failed to load avatar image:', this.config.avatarUrl),
            e.setAttribute('style', 'display:none;'));
          const a = this.shadowRoot.querySelector('.jade-avatar-fallback');
          a && a.setAttribute('style', 'display:flex;');
        }),
        e.addEventListener('load', () => {
          this.config.debug &&
            console.log('[JadeWidget] Avatar image loaded successfully:', this.config.avatarUrl);
        }));
      const t = this.shadowRoot.querySelector('.jade-header-avatar-img');
      t &&
        (t.addEventListener('error', () => {
          this.config.debug &&
            console.error(
              '[JadeWidget] Failed to load header avatar image:',
              this.config.avatarUrl
            );
          const a = t.parentElement;
          a && (a.innerHTML = '💬');
        }),
        t.addEventListener('load', () => {
          this.config.debug &&
            console.log(
              '[JadeWidget] Header avatar image loaded successfully:',
              this.config.avatarUrl
            );
        }));
    }
    fitInput(e) {
      ((e.style.height = 'auto'), (e.style.height = Math.min(e.scrollHeight, 100) + 'px'));
      const t = this.shadowRoot.querySelector('.jade-char-count');
      if (t) {
        const a = e.value.length;
        a > x * 0.8
          ? ((t.textContent = `${a}/${x}`), t.classList.add('jade-char-count-visible'))
          : ((t.textContent = ''), t.classList.remove('jade-char-count-visible'));
      }
    }
    toggleChat() {
      this.state.isOpen ? this.closeChat() : this.openChat();
    }
    openChat() {
      ((this.state.isOpen = !0),
        (this.state.showGreeting = !1),
        this.greetingTimeout && clearTimeout(this.greetingTimeout),
        u.setGreetingDismissed(),
        u.saveState({ isOpen: !0, showGreeting: !1 }),
        this.render(),
        this.scrollToBottom(),
        this.focusInput());
    }
    closeChat() {
      ((this.state.isOpen = !1),
        (this.isMenuOpen = !1),
        (this.showClearConfirm = !1),
        u.saveState({ isOpen: !1 }),
        this.render());
    }
    minimizeChat() {
      ((this.state.isMinimized = !0),
        (this.state.isOpen = !1),
        (this.isMenuOpen = !1),
        (this.showClearConfirm = !1),
        u.saveState({ isOpen: !1, isMinimized: !0 }),
        this.render());
    }
    closeGreeting() {
      ((this.state.showGreeting = !1), u.setGreetingDismissed(), this.render());
    }
    async handleSend(e) {
      const t = this.shadowRoot.querySelector('[data-input]');
      if (!t) return;
      const a = (e ?? t.value).trim();
      if (!a) return;
      const n = this.requests.begin();
      if (n === null) return;
      const i = { id: 'user-' + Date.now(), role: 'user', content: a, timestamp: Date.now() };
      (this.state.messages.push(i),
        u.saveMessages(this.state.messages),
        e === void 0 && (this.draft = ''),
        this.render(),
        this.scrollToBottom(),
        this.soundEnabled && this.unlockAudioContext());
      let o;
      try {
        o = await this.apiClient.sendMessage(a, this.state.conversationId);
      } catch (r) {
        if (!this.requests.finish(n)) return;
        console.error('Failed to send message:', r);
        const d = K(r),
          c = { id: 'error-' + Date.now(), role: 'assistant', content: d, timestamp: Date.now() };
        (this.state.messages.push(c),
          u.saveMessages(this.state.messages),
          this.render(),
          this.scrollToBottom());
        return;
      }
      this.requests.finish(n) &&
        (this.state.conversationId ||
          ((this.state.conversationId = o.conversationId), u.saveConversationId(o.conversationId)),
        this.state.messages.push({ ...o.message, searchResults: o.searchResults }),
        u.saveMessages(this.state.messages),
        this.playNotificationSound(),
        this.render(),
        this.scrollToBottom(),
        !this.isMenuOpen && !this.showClearConfirm && this.focusInput());
    }
    handleQuickReply(e) {
      this.handleSend(e);
    }
    showTypingIndicator() {
      this.removeTypingIndicator();
      const e = this.shadowRoot.querySelector('[data-messages-container]');
      if (e) {
        const t = document.createElement('div');
        ((t.className = 'jade-message jade-message-assistant'),
          t.setAttribute('data-typing-indicator', ''),
          (t.innerHTML = `
        <div class="jade-message-avatar assistant">💬</div>
        <div class="jade-message-content">
          <div class="jade-message-bubble">
            <div class="jade-typing-indicator">
              <div class="jade-typing-dot"></div>
              <div class="jade-typing-dot"></div>
              <div class="jade-typing-dot"></div>
            </div>
          </div>
        </div>
      `),
          e.appendChild(t),
          this.scrollToBottom());
      }
    }
    removeTypingIndicator() {
      const e = this.shadowRoot.querySelector('[data-typing-indicator]');
      e && e.remove();
    }
    unlockAudioContext() {
      try {
        (this.audioCtx ||
          (this.audioCtx = new (window.AudioContext || window.webkitAudioContext)()),
          this.audioCtx.state === 'suspended' && this.audioCtx.resume().catch(() => {}));
      } catch {}
    }
    playNotificationSound() {
      if (this.soundEnabled) {
        this.config.debug &&
          console.log('[JadeWidget] Playing notification sound (volume:', this.soundVolume, ')');
        try {
          this.audioCtx ||
            (this.audioCtx = new (window.AudioContext || window.webkitAudioContext)());
          const e = this.audioCtx,
            t = () => {
              const a = e.createGain();
              (a.gain.setValueAtTime(0, e.currentTime),
                a.gain.linearRampToValueAtTime(this.soundVolume * 0.3, e.currentTime + 0.02),
                a.gain.exponentialRampToValueAtTime(1e-4, e.currentTime + 0.5),
                a.connect(e.destination),
                [880, 1108].forEach((i, o) => {
                  const r = e.createOscillator();
                  ((r.type = 'sine'),
                    r.frequency.setValueAtTime(i, e.currentTime + o * 0.12),
                    r.connect(a),
                    r.start(e.currentTime + o * 0.12),
                    r.stop(e.currentTime + o * 0.12 + 0.35));
                }));
            };
          e.state === 'suspended'
            ? (this.config.debug &&
                console.warn(
                  '[JadeWidget] AudioContext suspended – attempting resume before chime'
                ),
              e
                .resume()
                .then(t)
                .catch(() => {
                  console.info(
                    '[JadeWidget] Notification sound skipped – AudioContext could not be resumed (likely no prior user gesture)'
                  );
                }))
            : t();
        } catch {}
      }
    }
    exportChat() {
      const e = {
          exportedAt: new Date().toISOString(),
          messages: this.state.messages.map(o => ({
            role: o.role,
            content: o.content,
            timestamp: new Date(o.timestamp).toISOString(),
          })),
        },
        t = JSON.stringify(e, null, 2),
        a = new Blob([t], { type: 'application/json' }),
        n = URL.createObjectURL(a),
        i = document.createElement('a');
      ((i.href = n),
        (i.download = `jade-chat-${new Date().toISOString().slice(0, 10)}.json`),
        document.body.appendChild(i),
        i.click(),
        document.body.removeChild(i),
        setTimeout(() => URL.revokeObjectURL(n), 500),
        this.exportToastTimeout && clearTimeout(this.exportToastTimeout),
        (this.showExportToast = !0),
        this.render(),
        (this.exportToastTimeout = window.setTimeout(() => {
          ((this.showExportToast = !1), this.render());
        }, 3e3)));
    }
    performClearChat() {
      (u.clearAll(),
        (this.isMenuOpen = !1),
        (this.showClearConfirm = !1),
        this.abandonConversation(),
        (this.state = {
          isOpen: !1,
          isMinimized: !1,
          showGreeting: !1,
          messages: this.getInitialMessages(),
        }),
        this.render());
    }
    abandonConversation() {
      (this.requests.cancel(),
        (this.draft = ''),
        (this.apiClient = new C(this.config.apiBaseUrl, this.config.authToken)));
    }
    scrollToBottom() {
      setTimeout(() => {
        const e = this.shadowRoot.querySelector('[data-messages-container]');
        e && (e.scrollTop = e.scrollHeight);
      }, 100);
    }
    focusInput() {
      setTimeout(() => {
        const e = this.shadowRoot.querySelector('[data-input]');
        e && e.focus();
      }, 100);
    }
    escapeHtml(e) {
      const t = document.createElement('div');
      return ((t.textContent = e), t.innerHTML);
    }
    shouldShowGreeting() {
      const e = u.loadMessages(),
        t = e.length === 0 || e.length === 1;
      return !this.state.isOpen && t && !u.isGreetingDismissed();
    }
    mount(e) {
      ((e || document.body).appendChild(this.container),
        this.shouldShowGreeting() &&
          (this.greetingTimeout = window.setTimeout(() => {
            ((this.state.showGreeting = !0), this.render());
          }, 1e3)));
    }
    unmount() {
      (this.requests.cancel(),
        this.container.remove(),
        this.greetingTimeout && clearTimeout(this.greetingTimeout),
        this.exportToastTimeout && clearTimeout(this.exportToastTimeout),
        this.audioCtx && (this.audioCtx.close().catch(() => {}), (this.audioCtx = void 0)),
        document.removeEventListener('keydown', this.escapeKeyHandler));
    }
    open() {
      this.openChat();
    }
    close() {
      this.closeChat();
    }
    toggle() {
      this.toggleChat();
    }
    reset() {
      (u.clearAll(),
        this.abandonConversation(),
        (this.state = {
          isOpen: !1,
          isMinimized: !1,
          showGreeting: !1,
          messages: this.getInitialMessages(),
        }),
        this.render());
    }
  }
  let l,
    f,
    j = 0;
  function ae() {
    (l == null || l.destroy(),
      (l = void 0),
      p.instance && (p.instance.unmount(), (p.instance = void 0)));
  }
  function se(s = {}) {
    j += 1;
    const e = j;
    (f !== void 0 && (window.clearTimeout(f), (f = void 0)), ae());
    const t = { ...$, ...s };
    f = window.setTimeout(() => {
      if (e !== j) return;
      const a = new Set(Array.from(document.querySelectorAll('.jade-widget-root'))),
        n = new te(t);
      n.mount();
      const i = Array.from(document.querySelectorAll('.jade-widget-root')),
        o = i.find(r => !a.has(r)) ?? i[i.length - 1];
      if (!o) {
        (n.unmount(), console.error('[JadeWidget] Unable to locate the mounted widget root.'));
        return;
      }
      ((p.instance = n), (l = new L(o, n, t)), l.start(), (f = void 0));
    }, t.showDelayMs);
  }
  const p = {
    init: se,
    open: () => {
      var s;
      (l == null || l.show('open-api'), (s = p.instance) == null || s.open());
    },
    close: () => {
      var s;
      (s = p.instance) == null || s.close();
    },
    toggle: () => {
      var s, e, t;
      if (!(l != null && l.isVisible())) {
        (l == null || l.show('toggle-api'), (s = p.instance) == null || s.open());
        return;
      }
      l != null && l.isOpen()
        ? (e = p.instance) == null || e.close()
        : (t = p.instance) == null || t.open();
    },
    hide: () => {
      l == null || l.hide('hide-api');
    },
    show: () => {
      l == null || l.show('show-api');
    },
    isOpen: () => (l == null ? void 0 : l.isOpen()) ?? !1,
    isVisible: () => (l == null ? void 0 : l.isVisible()) ?? !1,
    reset: () => {
      var s;
      (l == null || l.show('reset-api'), (s = p.instance) == null || s.reset());
    },
  };
  (typeof window < 'u' && (window.JadeWidget = p),
    (k.default = p),
    Object.defineProperties(k, {
      __esModule: { value: !0 },
      [Symbol.toStringTag]: { value: 'Module' },
    }));
})((this.JadeWidget = this.JadeWidget || {}));
