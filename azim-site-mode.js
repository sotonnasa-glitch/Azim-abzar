(() => {
  'use strict';
  if (window.__AZIM_SITE_MODE_LOADED) return;
  window.__AZIM_SITE_MODE_LOADED = true;

  const CACHE_KEY = 'azim_site_mode_v1';
  const DEFAULT_STATE = Object.freeze({
    mode: 'shop',
    inquiry_phone: '09122394597',
    inquiry_landline: '02155368240',
    inquiry_whatsapp: '09122394597',
    inquiry_telegram: '',
    show_prices_in_inquiry: true,
    updated_at: ''
  });

  function latinDigits(v) {
    return String(v ?? '')
      .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  }

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function isUuid(v) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(v || '').trim());
  }

  function normalizePhoneDigits(raw) {
    const cleaned = latinDigits(String(raw || '').split(/[|,،\n]/)[0] || '').replace(/[^\d+]/g, '');
    return cleaned.slice(0, 20);
  }

  function formatFaPhone(raw) {
    const d = normalizePhoneDigits(raw).replace(/^\+98/, '0');
    if (/^09\d{9}$/.test(d)) return d.slice(0, 4) + '-' + d.slice(4);
    if (/^021\d{8}$/.test(d)) return d.slice(0, 3) + '-' + d.slice(3);
    return d || String(raw || '').trim();
  }

  function safeImgUrl(raw) {
    const v = String(raw || '').trim();
    if (!v) return '';
    if (v.startsWith('./') || v.startsWith('/')) return v;
    try {
      const u = new URL(v, window.location.href);
      return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : '';
    } catch (_) {
      return '';
    }
  }

  function safeWhatsappUrl(raw, messageText) {
    const v = String(raw || '').trim();
    if (!v) return '';
    const msg = String(messageText || '').trim();
    const encMsg = encodeURIComponent(msg);
    if (/^https?:\/\//i.test(v)) {
      try {
        const u = new URL(v);
        if (u.protocol !== 'https:') return '';
        const host = u.hostname.toLowerCase();
        if (host !== 'wa.me' && host !== 'api.whatsapp.com' && host !== 'whatsapp.com') return '';
        if (msg) u.searchParams.set('text', msg);
        return u.href;
      } catch (_) { return ''; }
    }
    let digits = latinDigits(v).replace(/\D/g, '');
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (/^09\d{9}$/.test(digits)) digits = '98' + digits.slice(1);
    if (/^9\d{9}$/.test(digits)) digits = '98' + digits;
    if (digits.length < 10 || digits.length > 15) return '';
    return 'https://wa.me/' + digits + (encMsg ? '?text=' + encMsg : '');
  }

  function safeTelegramUrl(raw, messageText) {
    const v = String(raw || '').trim();
    if (!v) return '';
    const msg = String(messageText || '').trim();
    if (/^https?:\/\//i.test(v)) {
      try {
        const u = new URL(v);
        if (u.protocol !== 'https:') return '';
        const host = u.hostname.toLowerCase();
        if (host !== 't.me' && host !== 'telegram.me') return '';
        const seg = u.pathname.replace(/^\/+|\/+$/g, '').split('/')[0] || '';
        if (!seg || seg.toLowerCase() === 'share' || seg.toLowerCase() === 's' || seg.toLowerCase() === 'joinchat' || seg.startsWith('+')) return '';
        if (!/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(seg)) return '';
        const clean = new URL('https://t.me/' + seg);
        if (msg) clean.searchParams.set('text', msg);
        return clean.href;
      } catch (_) { return ''; }
    }
    const handle = v.replace(/^@+/, '').trim();
    if (!/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(handle)) return '';
    if (['share', 'joinchat'].includes(handle.toLowerCase())) return '';
    return 'https://t.me/' + handle + (msg ? '?text=' + encodeURIComponent(msg) : '');
  }

  function normalizePayload(payload, isActive) {
    if (isActive === false) return { ...DEFAULT_STATE };
    const p = (payload && typeof payload === 'object') ? payload : {};
    const mode = p.mode === 'inquiry' ? 'inquiry' : 'shop';
    return {
      mode,
      inquiry_phone: String(p.inquiry_phone ?? DEFAULT_STATE.inquiry_phone).trim() || DEFAULT_STATE.inquiry_phone,
      inquiry_landline: String(p.inquiry_landline ?? DEFAULT_STATE.inquiry_landline).trim(),
      inquiry_whatsapp: p.inquiry_whatsapp === undefined ? DEFAULT_STATE.inquiry_whatsapp : String(p.inquiry_whatsapp).trim(),
      inquiry_telegram: String(p.inquiry_telegram ?? '').trim(),
      show_prices_in_inquiry: p.show_prices_in_inquiry !== false,
      updated_at: String(p.updated_at || '')
    };
  }

  function readCache() {
    try {
      const raw = sessionStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return normalizePayload(parsed, true);
    } catch (_) {
      return null;
    }
  }

  function writeCache(st) {
    try { sessionStorage.setItem(CACHE_KEY, JSON.stringify(st)); } catch (_) {}
  }

  const PREVIEW_KEY = 'azim_site_mode_preview_v1';

  function isPreviewHost() {
    const h = String(window.location.hostname || '').toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h.endsWith('.run.app');
  }

  function readPreviewOverride() {
    try {
      const p = new URLSearchParams(window.location.search).get('preview_mode');
      if (p === 'auto') {
        sessionStorage.removeItem(PREVIEW_KEY);
        return '';
      }
      if (p === 'inquiry' || p === 'shop') {
        sessionStorage.setItem(PREVIEW_KEY, p);
        return p;
      }
      const saved = sessionStorage.getItem(PREVIEW_KEY);
      if (saved === 'inquiry' || saved === 'shop') return saved;
    } catch (_) {}
    return '';
  }

  let previewOverride = readPreviewOverride();
  let current = readCache() || { ...DEFAULT_STATE };
  if (previewOverride) {
    current.mode = previewOverride;
  } else if (isPreviewHost()) {
    current.mode = 'inquiry';
  }
  let resolvedOnce = false;
  let modalEl = null;
  let activeInquiryItem = null;

  function formatMoney(n) {
    const val = Number(n || 0);
    if (!(val > 0)) return '';
    return Math.round(val).toLocaleString('fa-IR') + ' تومان';
  }

  function buildInquiryUrl(item) {
    const params = new URLSearchParams();
    if (item?.name) params.set('product', String(item.name).trim());
    if (item?.code) params.set('code', String(item.code).trim());
    if (item?.variant_label) params.set('size', String(item.variant_label).trim());
    if (isUuid(item?.product_id)) params.set('product_id', String(item.product_id).trim());
    const qs = params.toString();
    return 'contact.html' + (qs ? '?' + qs : '');
  }

  function buildInquiryMessage(item) {
    const lines = ['سلام، درخواست استعلام قیمت و موجودی از سایت عظیم ابزار دارم:'];
    if (item?.name) lines.push('محصول: ' + String(item.name).trim());
    if (item?.code) lines.push('کد کالا: ' + String(item.code).trim());
    if (item?.variant_label) lines.push('سایز / مدل: ' + String(item.variant_label).trim());
    if (current.show_prices_in_inquiry && Number(item?.price) > 0) {
      lines.push('قیمت درج‌شده: ' + formatMoney(item.price));
    }
    return lines.join('\n');
  }

  function ensureStyles() {
    if (document.getElementById('azim-site-mode-style')) return;
    const style = document.createElement('style');
    style.id = 'azim-site-mode-style';
    style.textContent = `
      body[data-site-mode="inquiry"] header a[href*="cart"],
      body[data-site-mode="inquiry"] nav a[href*="cart"],
      body[data-site-mode="inquiry"] footer a[href*="cart"],
      body[data-site-mode="inquiry"] .az-nav a[href*="cart"],
      body[data-site-mode="inquiry"] a[data-cart-link],
      body[data-site-mode="inquiry"] .az-floating-cart,
      body[data-site-mode="inquiry"] #nav-btn-cart,
      body[data-site-mode="inquiry"] a.cart-link,
      body[data-site-mode="inquiry"] .header-cart-link,
      body[data-site-mode="inquiry"] .az-cart-link,
      body[data-site-mode="inquiry"] .az-nav-btn-cart,
      body[data-site-mode="inquiry"] [data-az-cart-nav] {
        display: none !important;
      }
      body[data-site-mode="inquiry"][data-hide-prices="1"] .price,
      body[data-site-mode="inquiry"][data-hide-prices="1"] #modalPrice,
      body[data-site-mode="inquiry"][data-hide-prices="1"] [data-selected-price] {
        visibility: hidden;
        height: 0;
        min-height: 0;
        margin: 0 !important;
        padding: 0 !important;
        overflow: hidden;
      }
      body[data-site-mode="inquiry"][data-hide-prices="1"] .price-box::after {
        content: 'استعلام قیمت تلفنی / آنلاین';
        display: inline-block;
        color: #f5b900;
        font-size: 13px;
        font-weight: 800;
      }
      .az-inq-backdrop {
        position: fixed;
        inset: 0;
        z-index: 10050;
        background: rgba(5, 8, 6, 0.82);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 14px;
        direction: rtl;
        font-family: Vazirmatn, Tahoma, system-ui, sans-serif;
      }
      .az-inq-backdrop.show { display: flex; animation: azInqFade .2s ease-out both; }
      @keyframes azInqFade { from { opacity: 0; } to { opacity: 1; } }
      @keyframes azInqPop {
        from { opacity: 0; transform: translateY(18px) scale(.96); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes azInqTileIn {
        from { opacity: 0; transform: translateY(10px); }
        to { opacity: 1; transform: translateY(0); }
      }
      @keyframes azInqWaPulse {
        0%, 100% { box-shadow: 0 0 0 0 rgba(37, 211, 102, 0.42); }
        60% { box-shadow: 0 0 0 8px rgba(37, 211, 102, 0); }
      }
      @keyframes azInqTgGlide {
        0%, 100% { transform: translate(0, 0) rotate(0deg); }
        45% { transform: translate(-2px, -2.5px) rotate(-6deg); }
        65% { transform: translate(1px, 0.5px) rotate(2deg); }
      }
      @keyframes azInqPhoneRing {
        0%, 72%, 100% { transform: rotate(0deg); }
        76% { transform: rotate(-14deg); }
        80% { transform: rotate(12deg); }
        84% { transform: rotate(-10deg); }
        88% { transform: rotate(8deg); }
        92% { transform: rotate(0deg); }
      }
      @keyframes azInqSheen {
        0% { transform: translateX(130%); }
        38%, 100% { transform: translateX(-140%); }
      }
      @media (prefers-reduced-motion: reduce) {
        .az-inq-backdrop.show,
        .az-inq-dialog,
        .az-inq-tile,
        .az-inq-icon-wrap.wa,
        .az-inq-icon-wrap.tg svg,
        .az-inq-icon-wrap.phone svg,
        .az-inq-card-icon,
        .az-inq-tile.phone::after {
          animation: none !important;
        }
      }
      .az-inq-card-icon {
        display: inline-block;
        vertical-align: middle;
        transform-origin: center;
      }
      a:hover .az-inq-card-icon,
      button:hover .az-inq-card-icon {
        animation: azInqPhoneRing 1.2s ease-in-out both;
      }
      @media (max-width: 900px) {
        .az-inq-backdrop {
          backdrop-filter: none !important;
          -webkit-backdrop-filter: none !important;
          background: rgba(5, 8, 6, 0.92);
        }
      }
      .az-inq-dialog {
        width: 100%;
        max-width: 500px;
        max-height: 92vh;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
        background:
          radial-gradient(circle at 85% 0%, rgba(245, 185, 0, 0.11), transparent 46%),
          radial-gradient(circle at 12% 18%, rgba(37, 211, 102, 0.08), transparent 42%),
          linear-gradient(180deg, #171d19 0%, #0e1210 100%);
        border: 1px solid rgba(245, 185, 0, 0.34);
        border-radius: 22px;
        box-shadow: 0 30px 90px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.08);
        color: #f1f4f2;
        padding: 18px;
        position: relative;
        animation: azInqPop .28s cubic-bezier(.22,1,.36,1) both;
      }
      .az-inq-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        margin-bottom: 13px;
      }
      .az-inq-title {
        margin: 0;
        font-size: 16.5px;
        font-weight: 900;
        color: #fff;
        letter-spacing: -0.01em;
      }
      .az-inq-sub {
        margin: 3px 0 0;
        font-size: 11.5px;
        color: #a9b5ad;
        line-height: 1.6;
      }
      .az-inq-close {
        width: 36px;
        height: 36px;
        border-radius: 12px;
        border: 1px solid rgba(255,255,255,.14);
        background: rgba(255,255,255,.05);
        color: #e6ece8;
        font-size: 20px;
        line-height: 1;
        cursor: pointer;
        flex-shrink: 0;
        transition: border-color .18s, color .18s, background .18s, transform .12s;
      }
      .az-inq-close:hover { border-color: rgba(245,185,0,.55); color: #ffd659; background: rgba(245,185,0,.09); }
      .az-inq-close:active { transform: scale(.93); }
      .az-inq-product {
        display: flex;
        gap: 12px;
        align-items: center;
        padding: 10px 12px;
        border-radius: 15px;
        background: rgba(255,255,255,.04);
        border: 1px solid rgba(255,255,255,.09);
        margin-bottom: 13px;
      }
      .az-inq-thumb {
        width: 60px;
        height: 60px;
        border-radius: 13px;
        object-fit: contain;
        padding: 5px;
        background: #ffffff;
        border: 1px solid rgba(255,255,255,.18);
        box-shadow: 0 6px 16px rgba(0,0,0,.35);
        flex-shrink: 0;
        box-sizing: border-box;
      }
      .az-inq-pmeta { min-width: 0; flex: 1; }
      .az-inq-pname { font-size: 14px; font-weight: 900; color: #fff; line-height: 1.45; }
      .az-inq-ptags { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 5px; font-size: 11px; color: #c7d1ca; }
      .az-inq-tag {
        padding: 2px 9px;
        border-radius: 999px;
        background: rgba(245,185,0,.12);
        border: 1px solid rgba(245,185,0,.26);
        color: #ffd866;
        font-weight: 700;
      }
      .az-inq-tag.price {
        background: rgba(46,213,115,.11);
        border-color: rgba(46,213,115,.28);
        color: #8bf5b5;
      }
      .az-inq-msgbox {
        margin-bottom: 13px;
        border-radius: 14px;
        border: 1px solid rgba(255,255,255,.1);
        background: rgba(8,11,9,.72);
        padding: 9px 11px 10px;
      }
      .az-inq-msghead {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 6px;
        font-size: 11.5px;
        font-weight: 800;
        color: #d7e0da;
      }
      .az-inq-msghead span {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .az-inq-msghead small {
        font-size: 10.5px;
        font-weight: 600;
        color: #8fa096;
      }
      .az-inq-msgarea {
        width: 100%;
        box-sizing: border-box;
        min-height: 76px;
        resize: vertical;
        border-radius: 10px;
        border: 1px solid rgba(255,255,255,.09);
        background: rgba(255,255,255,.025);
        color: #e8efe9;
        padding: 8px 10px;
        font-size: 12px;
        line-height: 1.75;
        font-family: inherit;
        transition: border-color .16s;
      }
      .az-inq-msgarea:focus { outline: none; border-color: rgba(245,185,0,.55); }
      .az-inq-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 9px;
        margin-bottom: 12px;
      }
      .az-inq-tile {
        position: relative;
        overflow: hidden;
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 60px;
        padding: 10px 11px;
        border-radius: 15px;
        border: 1px solid rgba(255,255,255,.11);
        background: rgba(255,255,255,.045);
        color: #f4f7f5;
        text-decoration: none;
        cursor: pointer;
        font-family: inherit;
        text-align: right;
        transition: transform .15s cubic-bezier(.22,1,.36,1), border-color .2s, background .2s, box-shadow .2s;
        animation: azInqTileIn .32s cubic-bezier(.22,1,.36,1) both;
      }
      .az-inq-tile:nth-child(2) { animation-delay: 40ms; }
      .az-inq-tile:nth-child(3) { animation-delay: 80ms; }
      .az-inq-tile:nth-child(4) { animation-delay: 120ms; }
      .az-inq-tile:nth-child(5) { animation-delay: 160ms; }
      .az-inq-tile:nth-child(6) { animation-delay: 200ms; }
      .az-inq-tile:hover { transform: translateY(-2px); }
      .az-inq-tile:active { transform: scale(.97); }
      .az-inq-tile.full { grid-column: 1 / -1; }
      .az-inq-icon-wrap {
        width: 38px;
        height: 38px;
        border-radius: 12px;
        display: grid;
        place-items: center;
        flex-shrink: 0;
        background: rgba(255,255,255,.08);
      }
      .az-inq-icon-wrap svg { width: 20px; height: 20px; display: block; }
      .az-inq-ttext { min-width: 0; display: grid; gap: 1px; }
      .az-inq-ttext b { font-size: 13px; font-weight: 900; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .az-inq-ttext small { font-size: 10.5px; font-weight: 600; color: rgba(235,242,238,.72); line-height: 1.35; }
      .az-inq-ltr { direction: ltr; unicode-bidi: isolate; display: inline-block; font-variant-numeric: tabular-nums; }

      .az-inq-tile.wa {
        background: linear-gradient(135deg, rgba(37,211,102,.22), rgba(18,140,126,.18));
        border-color: rgba(37,211,102,.48);
        color: #ecfff3;
        box-shadow: 0 8px 24px rgba(37,211,102,.14);
      }
      .az-inq-tile.wa:hover { border-color: rgba(37,211,102,.85); box-shadow: 0 12px 28px rgba(37,211,102,.24); }
      .az-inq-icon-wrap.wa {
        background: linear-gradient(135deg, #25D366, #128C7E);
        color: #fff;
        animation: azInqWaPulse 2.3s ease-out infinite;
      }

      .az-inq-tile.tg {
        background: linear-gradient(135deg, rgba(34,158,217,.22), rgba(24,119,180,.18));
        border-color: rgba(34,158,217,.5);
        color: #edf8ff;
        box-shadow: 0 8px 24px rgba(34,158,217,.14);
      }
      .az-inq-tile.tg:hover { border-color: rgba(56,189,248,.85); box-shadow: 0 12px 28px rgba(34,158,217,.24); }
      .az-inq-icon-wrap.tg {
        background: linear-gradient(135deg, #2AABEE, #229ED9);
        color: #fff;
      }
      .az-inq-icon-wrap.tg svg { animation: azInqTgGlide 2.8s ease-in-out infinite; }

      .az-inq-tile.phone {
        background: linear-gradient(135deg, #f7c318, #d89b00);
        border-color: rgba(255,222,102,.65);
        color: #14120a;
        box-shadow: 0 10px 26px rgba(245,185,0,.22);
      }
      .az-inq-tile.phone::after {
        content: '';
        position: absolute;
        inset: 0;
        background: linear-gradient(105deg, transparent 35%, rgba(255,255,255,.32) 50%, transparent 65%);
        animation: azInqSheen 4.4s ease-in-out infinite;
        pointer-events: none;
      }
      .az-inq-tile.phone .az-inq-ttext small { color: rgba(20,18,10,.76); }
      .az-inq-icon-wrap.phone {
        background: rgba(20,18,10,.14);
        color: #14120a;
      }
      .az-inq-icon-wrap.phone svg { animation: azInqPhoneRing 3s ease-in-out infinite; }

      .az-inq-tile.landline {
        background: rgba(255,255,255,.05);
        border-color: rgba(245,185,0,.24);
      }
      .az-inq-tile.landline:hover { border-color: rgba(245,185,0,.55); background: rgba(245,185,0,.09); }
      .az-inq-icon-wrap.landline { background: rgba(245,185,0,.14); color: #ffd659; }

      .az-inq-tile.form:hover, .az-inq-tile.copy:hover {
        border-color: rgba(245,185,0,.48);
        background: rgba(255,255,255,.085);
      }
      .az-inq-tile.copy.copied {
        border-color: rgba(46,213,115,.65);
        background: rgba(46,213,115,.15);
        color: #9af8be;
      }
      .az-inq-icon-wrap.form { background: rgba(255,255,255,.09); color: #e2e8e4; }
      .az-inq-icon-wrap.copy { background: rgba(255,255,255,.09); color: #e2e8e4; }

      .az-inq-btn {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        min-height: 44px;
        padding: 9px 14px;
        border-radius: 12px;
        border: 1px solid rgba(255,255,255,.14);
        background: rgba(255,255,255,.06);
        color: #f3f6f4;
        text-decoration: none;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
        transition: filter .16s, transform .12s;
        font-family: inherit;
      }
      .az-inq-btn.primary {
        background: linear-gradient(135deg, #f5b900, #d89b00);
        border-color: rgba(255,214,89,.6);
        color: #111;
      }
      .az-inq-btn.primary:hover { filter: brightness(1.06); }
      .az-inq-btn:active { transform: scale(.98); }
      .az-inq-divider {
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: 11px;
        font-weight: 700;
        color: #93a098;
        margin: 12px 0;
      }
      .az-inq-divider::before, .az-inq-divider::after {
        content: '';
        flex: 1;
        height: 1px;
        background: rgba(255,255,255,.09);
      }
      .az-inq-form {
        display: grid;
        gap: 9px;
      }
      .az-inq-row {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 9px;
      }
      @media (max-width: 420px) {
        .az-inq-row { grid-template-columns: 1fr; }
        .az-inq-tile { min-height: 56px; padding: 9px 10px; gap: 8px; }
        .az-inq-icon-wrap { width: 34px; height: 34px; border-radius: 10px; }
        .az-inq-ttext b { font-size: 12.2px; }
        .az-inq-ttext small { font-size: 10px; }
      }
      .az-inq-input, .az-inq-textarea {
        width: 100%;
        box-sizing: border-box;
        border-radius: 11px;
        border: 1px solid rgba(255,255,255,.14);
        background: rgba(8,11,9,.85);
        color: #fff;
        padding: 10px 12px;
        font-size: 13px;
        font-family: inherit;
      }
      .az-inq-input:focus, .az-inq-textarea:focus {
        outline: none;
        border-color: #f5b900;
      }
      .az-inq-status {
        font-size: 12px;
        line-height: 1.7;
        border-radius: 10px;
        padding: 8px 10px;
        display: none;
      }
      .az-inq-status.ok { display: block; background: rgba(46,213,115,.12); border: 1px solid rgba(46,213,115,.35); color: #8ff5b7; }
      .az-inq-status.err { display: block; background: rgba(255,107,107,.12); border: 1px solid rgba(255,107,107,.35); color: #ffb3b3; }
    `;
    document.head.appendChild(style);
  }

  function apply() {
    ensureStyles();
    if (!document.body) return;
    const isInq = current.mode === 'inquiry';
    if (isInq) {
      document.body.dataset.siteMode = 'inquiry';
      if (current.show_prices_in_inquiry) delete document.body.dataset.hidePrices;
      else document.body.dataset.hidePrices = '1';
    } else {
      delete document.body.dataset.siteMode;
      delete document.body.dataset.hidePrices;
    }

    const inqIconSvg = '<svg class="az-inq-card-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>';

    document.querySelectorAll('[data-cart-add-link]').forEach(el => {
      if (el.getAttribute('aria-disabled') === 'true') return;
      if (isInq) {
        if (!el.dataset.azShopHtml) el.dataset.azShopHtml = el.innerHTML;
        if (!el.dataset.azShopAria && el.getAttribute('aria-label')) el.dataset.azShopAria = el.getAttribute('aria-label');
        el.innerHTML = inqIconSvg + '<span>استعلام کالا</span>';
        el.setAttribute('aria-label', 'استعلام قیمت و موجودی این کالا');
      } else if (el.dataset.azShopHtml) {
        el.innerHTML = el.dataset.azShopHtml;
        if (el.dataset.azShopAria) el.setAttribute('aria-label', el.dataset.azShopAria);
      }
    });

    const modalCartBtn = document.getElementById('modalCartBtn');
    if (modalCartBtn) {
      if (isInq) {
        if (!modalCartBtn.dataset.azShopHtml) modalCartBtn.dataset.azShopHtml = modalCartBtn.innerHTML;
        modalCartBtn.innerHTML = inqIconSvg + '<span>استعلام سریع کالا</span>';
      } else if (modalCartBtn.dataset.azShopHtml) {
        modalCartBtn.innerHTML = modalCartBtn.dataset.azShopHtml;
      }
    }

    const modalOrderText = document.getElementById('modalOrderBtnText');
    if (modalOrderText) {
      if (isInq) {
        if (!modalOrderText.dataset.azShopText) modalOrderText.dataset.azShopText = modalOrderText.textContent;
        modalOrderText.textContent = 'ثبت فرم استعلام';
      } else if (modalOrderText.dataset.azShopText) {
        modalOrderText.textContent = modalOrderText.dataset.azShopText;
      }
    }

    document.querySelectorAll('[data-add-cart]').forEach(btn => {
      const sp = btn.querySelector('span');
      if (!sp) return;
      if (isInq) {
        if (!sp.dataset.azShopText) sp.dataset.azShopText = sp.textContent;
        sp.textContent = 'استعلام کالا';
      } else if (sp.dataset.azShopText) {
        sp.textContent = sp.dataset.azShopText;
      }
    });
  }

  function closeInquiryModal() {
    if (!modalEl) return;
    modalEl.classList.remove('show');
    document.body.style.overflow = '';
    activeInquiryItem = null;
  }

  function safeTelegramActionUrl(raw, messageText) {
    const direct = safeTelegramUrl(raw, messageText);
    return direct ? { url: direct, isDirect: true } : null;
  }

  function ensureModal() {
    if (modalEl) return modalEl;
    ensureStyles();
    const wrap = document.createElement('div');
    wrap.id = 'azimInquiryModal';
    wrap.className = 'az-inq-backdrop';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-labelledby', 'azInqModalTitle');
    wrap.innerHTML = `
      <div class="az-inq-dialog">
        <div class="az-inq-head">
          <div>
            <h3 class="az-inq-title" id="azInqModalTitle">استعلام قیمت و موجودی کالا</h3>
            <p class="az-inq-sub">پیام آماده است؛ روی اپ دلخواه بزن و ارسال کن.</p>
          </div>
          <button type="button" class="az-inq-close" id="azInqCloseBtn" aria-label="بستن">×</button>
        </div>
        <div class="az-inq-product" id="azInqProductBox"></div>
        <div class="az-inq-grid" id="azInqActionsGrid"></div>
        <div class="az-inq-msgbox">
          <div class="az-inq-msghead">
            <span>پیام آماده برای ارسال</span>
            <small>قابل ویرایش قبل از ارسال</small>
          </div>
          <textarea class="az-inq-msgarea" id="azInqPreparedMsg" rows="3" maxlength="900" aria-label="متن پیام آماده استعلام"></textarea>
        </div>
        <div class="az-inq-divider">یا ثبت سریع شماره برای تماس واحد فروش</div>
        <form class="az-inq-form" id="azInqQuickForm" novalidate>
          <div class="az-inq-row">
            <input class="az-inq-input" id="azInqName" name="full_name" required maxlength="120" placeholder="نام و نام خانوادگی *">
            <input class="az-inq-input" id="azInqMobile" name="mobile" required inputmode="tel" dir="ltr" maxlength="20" placeholder="0912...">
          </div>
          <button type="submit" class="az-inq-btn primary" id="azInqSubmitBtn">ثبت درخواست تماس</button>
          <div class="az-inq-status" id="azInqStatus" role="status"></div>
        </form>
      </div>
    `;
    document.body.appendChild(wrap);
    modalEl = wrap;

    wrap.addEventListener('click', e => {
      if (e.target === wrap) closeInquiryModal();
    });
    wrap.querySelector('#azInqCloseBtn')?.addEventListener('click', closeInquiryModal);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && modalEl.classList.contains('show')) closeInquiryModal();
    });

    wrap.querySelector('#azInqQuickForm')?.addEventListener('submit', async e => {
      e.preventDefault();
      const status = wrap.querySelector('#azInqStatus');
      const btn = wrap.querySelector('#azInqSubmitBtn');
      const fullName = String(wrap.querySelector('#azInqName')?.value || '').trim();
      const mobileRaw = String(wrap.querySelector('#azInqMobile')?.value || '').trim();
      const mobile = normalizePhoneDigits(mobileRaw).replace(/^\+98/, '0');
      const prepared = String(wrap.querySelector('#azInqPreparedMsg')?.value || '').trim();

      if (fullName.length < 2) {
        status.className = 'az-inq-status err';
        status.textContent = 'لطفاً نام و نام خانوادگی خود را وارد کنید.';
        return;
      }
      if (!/^0?\d{9,12}$/.test(mobile)) {
        status.className = 'az-inq-status err';
        status.textContent = 'لطفاً شماره تماس معتبر وارد کنید (مثلاً 0912...).';
        return;
      }

      const base = String(window.AZIM_SUPABASE_URL || '').replace(/\/+$/, '');
      const key = String(window.AZIM_SUPABASE_ANON_KEY || '').trim();
      if (!base || !key) {
        status.className = 'az-inq-status err';
        status.textContent = 'اتصال ثبت استعلام در دسترس نیست. لطفاً از واتساپ، تلگرام یا تماس تلفنی استفاده کنید.';
        return;
      }

      const item = activeInquiryItem || {};
      const payload = {
        full_name: fullName,
        mobile,
        subject: 'استعلام قیمت و موجودی کالا',
        details: prepared || buildInquiryMessage(item),
        product_id: isUuid(item.product_id) ? String(item.product_id).trim() : null
      };

      btn.disabled = true;
      btn.textContent = 'در حال ارسال...';
      status.className = 'az-inq-status';
      status.textContent = '';

      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : null;
      try {
        const res = await fetch(base + '/rest/v1/inquiries', {
          method: 'POST',
          headers: {
            apikey: key,
            Authorization: 'Bearer ' + key,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal'
          },
          body: JSON.stringify(payload),
          signal: ctrl?.signal
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        status.className = 'az-inq-status ok';
        status.textContent = 'درخواست شما ثبت شد. کارشناسان عظیم ابزار در اسرع وقت تماس می‌گیرند.';
        wrap.querySelector('#azInqQuickForm')?.reset();
      } catch (_) {
        status.className = 'az-inq-status err';
        status.textContent = 'ثبت درخواست انجام نشد. لطفاً از واتساپ، تلگرام یا تماس مستقیم استفاده کنید.';
      } finally {
        if (timer) clearTimeout(timer);
        btn.disabled = false;
        btn.textContent = 'ثبت درخواست تماس';
      }
    });

    return modalEl;
  }

  function openInquiryModal(rawItem) {
    const item = rawItem || {};
    activeInquiryItem = item;
    const el = ensureModal();

    const imgUrl = safeImgUrl(item.img);
    const pbox = el.querySelector('#azInqProductBox');
    const tags = [];
    if (item.code) tags.push('<span class="az-inq-tag">کد: <bdi dir="ltr">' + esc(item.code) + '</bdi></span>');
    if (item.variant_label) tags.push('<span class="az-inq-tag">مدل/سایز: ' + esc(item.variant_label) + '</span>');
    if (current.show_prices_in_inquiry && Number(item.price) > 0) {
      tags.push('<span class="az-inq-tag price">' + esc(formatMoney(item.price)) + '</span>');
    }
    pbox.innerHTML =
      (imgUrl ? '<img class="az-inq-thumb" src="' + esc(imgUrl) + '" alt="' + esc(item.name || 'محصول') + '">' : '') +
      '<div class="az-inq-pmeta">' +
      '<div class="az-inq-pname">' + esc(item.name || 'محصول انتخابی') + '</div>' +
      (tags.length ? '<div class="az-inq-ptags">' + tags.join('') + '</div>' : '') +
      '</div>';

    const messageInput = el.querySelector('#azInqPreparedMsg');
    const initialMsg = buildInquiryMessage(item);
    if (messageInput) messageInput.value = initialMsg;

    const getCurrentMessage = () => (messageInput?.value || initialMsg).trim() || initialMsg;
    const mobileTel = normalizePhoneDigits(current.inquiry_phone);
    const landlineTel = normalizePhoneDigits(current.inquiry_landline);
    const contactUrl = buildInquiryUrl(item);

    const waSvg = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.46 0 .08 5.38.08 11.98c0 2.11.55 4.17 1.6 5.99L0 24l6.2-1.63a11.93 11.93 0 0 0 5.86 1.5h.01c6.6 0 11.98-5.38 11.98-11.98 0-3.2-1.25-6.21-3.53-8.41ZM12.06 21.8h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.68.97.98-3.59-.23-.37a9.87 9.87 0 0 1-1.51-5.24c0-5.46 4.44-9.9 9.9-9.9 2.64 0 5.13 1.03 7 2.9a9.83 9.83 0 0 1 2.9 7c0 5.46-4.44 9.9-9.96 9.82Zm5.43-7.42c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.62.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z"/></svg>';
    const tgSvg = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9.78 18.65l.28-4.23 7.68-6.92c.34-.31-.07-.46-.52-.19L7.74 13.3 3.64 12c-.88-.25-.89-.86.2-1.3l15.97-6.16c.73-.33 1.43.18 1.15 1.3l-2.72 12.81c-.19.91-.74 1.13-1.5.71L12.6 16.3l-1.99 1.93c-.23.23-.42.42-.83.42z"/></svg>';
    const phoneSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>';
    const landlineSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="10" rx="2"/><circle cx="12" cy="15" r="2.5"/><path d="M3 7.5C5.6 5.2 8.7 4 12 4s6.4 1.2 9 3.5"/><path d="M3 7.5v2a1 1 0 0 0 1 1h2M21 7.5v2a1 1 0 0 1-1 1h-2"/></svg>';
    const formSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>';
    const copySvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
    const checkSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';

    const initialWaUrl = safeWhatsappUrl(current.inquiry_whatsapp, initialMsg);
    const initialTg = safeTelegramActionUrl(current.inquiry_telegram, initialMsg);

    const tiles = [];
    if (initialWaUrl) {
      tiles.push(
        '<a class="az-inq-tile wa' + (initialTg ? '' : ' full') + '" id="azInqWaBtn" href="' + esc(initialWaUrl) + '" target="_blank" rel="noopener noreferrer">' +
        '<span class="az-inq-icon-wrap wa">' + waSvg + '</span>' +
        '<span class="az-inq-ttext"><b>واتساپ</b><small>ارسال پیام آماده در چت</small></span>' +
        '</a>'
      );
    }
    if (initialTg) {
      tiles.push(
        '<a class="az-inq-tile tg' + (initialWaUrl ? '' : ' full') + '" id="azInqTgBtn" href="' + esc(initialTg.url) + '" target="_blank" rel="noopener noreferrer">' +
        '<span class="az-inq-icon-wrap tg">' + tgSvg + '</span>' +
        '<span class="az-inq-ttext"><b>تلگرام</b><small>ارسال مستقیم به آیدی فروش</small></span>' +
        '</a>'
      );
    }
    if (mobileTel) {
      tiles.push(
        '<a class="az-inq-tile phone' + (landlineTel ? '' : ' full') + '" href="tel:' + esc(mobileTel) + '">' +
        '<span class="az-inq-icon-wrap phone">' + phoneSvg + '</span>' +
        '<span class="az-inq-ttext"><b>تماس موبایل</b><small><bdi dir="ltr" class="az-inq-ltr">' + esc(formatFaPhone(mobileTel)) + '</bdi></small></span>' +
        '</a>'
      );
    }
    if (landlineTel) {
      tiles.push(
        '<a class="az-inq-tile landline" href="tel:' + esc(landlineTel) + '">' +
        '<span class="az-inq-icon-wrap landline">' + landlineSvg + '</span>' +
        '<span class="az-inq-ttext"><b>تلفن ثابت</b><small><bdi dir="ltr" class="az-inq-ltr">' + esc(formatFaPhone(landlineTel)) + '</bdi></small></span>' +
        '</a>'
      );
    }
    tiles.push(
      '<a class="az-inq-tile form" href="' + esc(contactUrl) + '">' +
      '<span class="az-inq-icon-wrap form">' + formSvg + '</span>' +
      '<span class="az-inq-ttext"><b>فرم کامل</b><small>ثبت با مشخصات کالا</small></span>' +
      '</a>'
    );
    tiles.push(
      '<button type="button" class="az-inq-tile copy" id="azInqCopyBtn">' +
      '<span class="az-inq-icon-wrap copy" id="azInqCopyIcon">' + copySvg + '</span>' +
      '<span class="az-inq-ttext"><b id="azInqCopyLabel">کپی پیام</b><small>ذخیره مشخصات کالا</small></span>' +
      '</button>'
    );

    const grid = el.querySelector('#azInqActionsGrid');
    grid.innerHTML = tiles.join('');

    const syncLiveLinks = () => {
      const msgText = getCurrentMessage();
      const waBtn = el.querySelector('#azInqWaBtn');
      const tgBtn = el.querySelector('#azInqTgBtn');
      if (waBtn) {
        const nextWa = safeWhatsappUrl(current.inquiry_whatsapp, msgText);
        if (nextWa) waBtn.href = nextWa;
      }
      if (tgBtn) {
        const nextTg = safeTelegramActionUrl(current.inquiry_telegram, msgText);
        if (nextTg?.url) tgBtn.href = nextTg.url;
      }
    };
    if (messageInput) messageInput.oninput = syncLiveLinks;

    const copyBtn = el.querySelector('#azInqCopyBtn');
    const copyLabel = el.querySelector('#azInqCopyLabel');
    const copyIcon = el.querySelector('#azInqCopyIcon');
    if (copyBtn) {
      copyBtn.onclick = () => {
        const textToCopy = getCurrentMessage();
        const done = () => {
          copyBtn.classList.add('copied');
          if (copyLabel) copyLabel.textContent = 'کپی شد!';
          if (copyIcon) copyIcon.innerHTML = checkSvg;
          setTimeout(() => {
            copyBtn.classList.remove('copied');
            if (copyLabel) copyLabel.textContent = 'کپی پیام';
            if (copyIcon) copyIcon.innerHTML = copySvg;
          }, 1900);
        };
        const fallback = () => {
          try {
            const ta = document.createElement('textarea');
            ta.value = textToCopy;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
            done();
          } catch (_) {
            if (copyLabel) copyLabel.textContent = 'کپی نشد';
          }
        };
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(textToCopy).then(done).catch(fallback);
        } else {
          fallback();
        }
      };
    }

    const status = el.querySelector('#azInqStatus');
    if (status) { status.className = 'az-inq-status'; status.textContent = ''; }

    el.classList.add('show');
    document.body.style.overflow = 'hidden';
  }

  async function refresh() {
    const base = String(window.AZIM_SUPABASE_URL || '').replace(/\/+$/, '');
    const key = String(window.AZIM_SUPABASE_ANON_KEY || '').trim();
    if (!base || !key) {
      resolvedOnce = true;
      apply();
      window.dispatchEvent(new CustomEvent('azim:site-mode-changed', { detail: { ...current } }));
      return current;
    }

    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 6000) : null;
    try {
      const url = base + '/rest/v1/site_content?select=payload,is_active&section_key=eq.site_mode&is_active=eq.true&limit=1';
      const res = await fetch(url, {
        headers: { apikey: key, Authorization: 'Bearer ' + key, Accept: 'application/json' },
        cache: 'no-store',
        signal: ctrl?.signal
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const rows = await res.json();
      const row = Array.isArray(rows) ? rows[0] : null;
      current = row
        ? normalizePayload(row.payload, row.is_active)
        : { ...DEFAULT_STATE, mode: isPreviewHost() ? 'inquiry' : 'shop' };
      if (previewOverride) current.mode = previewOverride;
      writeCache(current);
    } catch (_) {
      // Keep cached or preview/default state without blocking storefront.
    } finally {
      if (timer) clearTimeout(timer);
      resolvedOnce = true;
      apply();
      window.dispatchEvent(new CustomEvent('azim:site-mode-changed', { detail: { ...current } }));
    }
    return current;
  }

  window.AZIM_SITE_MODE = {
    get: () => ({ ...current }),
    isResolved: () => resolvedOnce,
    isInquiry: () => current.mode === 'inquiry',
    showsPrices: () => current.mode !== 'inquiry' || current.show_prices_in_inquiry !== false,
    refresh,
    apply,
    buildInquiryUrl,
    openInquiryModal,
    closeInquiryModal
  };

  function boot() {
    apply();
    refresh().catch(() => {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
