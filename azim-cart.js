(function(){
  'use strict';

  const KEY = 'azim_abzar_cart_v2';
  const CART_SCHEMA_VERSION = 'v13';
  const SUPABASE_URL = window.AZIM_SUPABASE_URL || '';
  const ANON_KEY = window.AZIM_SUPABASE_ANON_KEY || '';

  const state = {
    items: [],
    couponCode: '',
    coupon: null,
    syncing: false
  };

  const fmt = n => new Intl.NumberFormat('fa-IR').format(Math.max(0, Number(n) || 0));
  const money = n => fmt(n) + ' تومان';
  function friendlyError(error, fallback){
    const message = String(error?.message || '');
    if(error instanceof TypeError || /Failed to fetch|Load failed|NetworkError|network request failed/i.test(message)){
      return 'خطا در اتصال به سرور فروشگاه. اتصال اینترنت یا آدرس سرویس را بررسی کنید.';
    }
    return message || fallback;
  }

  const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));

  function parseCartList(raw){
    try{
      const data = raw ? JSON.parse(raw) : [];
      return Array.isArray(data) ? data.filter(Boolean).map(x => ({
        key: String(x.key || ((x.product_id || '')+'|'+(x.variant_label || ''))),
        product_id: String(x.product_id || ''),
        code: String(x.code || ''),
        name: String(x.name || 'محصول'),
        img: String(x.img || ''),
        variant_label: x.variant_label ? String(x.variant_label) : '',
        unit_price: Number(x.unit_price || 0),
        base_price: Number(x.base_price || x.unit_price || 0),
        price_missing: x.price_missing === true,
        unavailable: x.unavailable === true,
        qty: Math.min(99, Math.max(1, Number(x.qty || 1)))
      })).filter(x => x.product_id) : [];
    }catch(_){ return []; }
  }

  // www.azimabzar.com and azimabzar.com are separate browser origins, so
  // localStorage is not shared between them. Keep a compact cookie mirror as
  // a cross-host backup and merge it on every read.
  function readCookieShadow(){
    try{
      const m = document.cookie.match(/(?:^|;\s*)azim_cart_shadow=([^;]*)/);
      return m ? parseCartList(decodeURIComponent(m[1])) : [];
    }catch(_){ return []; }
  }

  function writeCookieShadow(items){
    try{
      const compact = items.slice(0,25).map(x => ({
        key:String(x.key || ''),
        product_id:String(x.product_id || ''),
        code:String(x.code || ''),
        name:String(x.name || ''),
        img:String(x.img || ''),
        variant_label:String(x.variant_label || ''),
        qty:Math.min(99,Math.max(1,Number(x.qty || 1))),
        unit_price:Number(x.unit_price || 0),
        base_price:Number(x.base_price || x.unit_price || 0),
        price_missing:x.price_missing === true,
        unavailable:x.unavailable === true
      }));
      const value = encodeURIComponent(JSON.stringify(compact));
      // Use the parent domain only on the production domain. On other hosts
      // (e.g. localhost/GitHub Pages) fall back to a host-only cookie.
      const domain = /(^|\.)azimabzar\.com$/i.test(location.hostname) ? '; Domain=.azimabzar.com' : '';
      document.cookie = 'azim_cart_shadow=' + value + domain + '; Path=/; Max-Age=2592000; Secure; SameSite=Lax';
      return readCookieShadow().length > 0;
    }catch(_){ return false; }
  }

  function clearCookieShadow(){
    try{
      const domain = /(^|\.)azimabzar\.com$/i.test(location.hostname) ? '; Domain=.azimabzar.com' : '';
      document.cookie = 'azim_cart_shadow=; Path=/; Max-Age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT' + domain + '; Secure; SameSite=Lax';
    }catch(_){}
  }

  function read(){
    let localItems = [];
    try{ localItems = parseCartList(localStorage.getItem(KEY)); }catch(_){}
    const shadowItems = readCookieShadow();

    // Merge both stores by stable product+variant key. This makes a cart
    // survive switching between www and apex hosts without losing either side.
    const merged = new Map();
    for(const item of shadowItems) merged.set(item.key,{...item});
    for(const item of localItems){
      const prev = merged.get(item.key);
      // Prefer local values, but preserve richer display metadata from the
      // cookie shadow when an older local cart is missing it.
      merged.set(item.key, prev ? {
        ...prev,
        ...item,
        name: item.name && item.name !== 'محصول' ? item.name : (prev.name || item.name),
        img: item.img || prev.img || ''
      } : {...item});
    }

    state.items = [...merged.values()];
    return state.items;
  }

  function write(){
    const serialized = JSON.stringify(state.items);
    let localOk = false;
    let cookieOk = false;
    try{
      localStorage.setItem(KEY, serialized);
      localOk = parseCartList(localStorage.getItem(KEY)).length === state.items.length;
    }catch(_){}
    if(state.items.length) cookieOk = writeCookieShadow(state.items);
    else {
      clearCookieShadow();
      cookieOk = readCookieShadow().length === 0;
    }
    updateBadges();
    return localOk || cookieOk;
  }

  // Always reconcile in-memory state with localStorage before a read operation.
  // This prevents stale state when another page/script has just changed the cart.
  function refresh(){
    read();
    updateBadges();
    return state.items;
  }

  function find(key){ return state.items.find(x => x.key === key); }

  function add(item){
    read();
    const productId = String(item?.product_id || item?.id || '');
    if(!productId) return false;
    const variant = String(item?.variant_label || item?.variant || '');
    const price = Number(item?.unit_price ?? item?.price ?? 0);
    if(!(price > 0)) return false;
    const key = productId + '|' + variant;
    const existing = find(key);
    if(existing){
      existing.qty = Math.min(99, existing.qty + Math.max(1, Number(item.qty || 1)));
    }else{
      state.items.push({
        key, product_id:productId, code:String(item.code || productId),
        name:String(item.name || 'محصول'), img:String(item.img || ''),
        variant_label:variant, unit_price:price, base_price:Number(item.base_price ?? price),
        qty:Math.min(99, Math.max(1, Number(item.qty || 1)))
      });
    }
    return write();
  }

  function update(key, qty){
    const x = find(key);
    if(!x) return;
    x.qty = Math.min(99, Math.max(1, Number(qty || 1)));
    write();
  }

  function remove(key){
    read();
    state.items = state.items.filter(x => String(x.key) !== String(key));
    write();
    return true;
  }

  function clear(){
    state.items = [];
    state.couponCode = '';
    state.coupon = null;
    try{ localStorage.removeItem(KEY); }catch(_){}
    clearCookieShadow();
    updateBadges();
  }

  function count(){
    read();
    return state.items.reduce((s,x)=>s + Number(x.qty || 0),0);
  }

  function subtotal(){
    read();
    return state.items.reduce((s,x)=>s + Number(x.unit_price||0)*Number(x.qty||0),0);
  }

  function updateBadges(){
    const n = count();
    document.querySelectorAll('[data-cart-count]').forEach(el => {
      el.textContent = n.toLocaleString('fa-IR');
      el.hidden = n < 1;
      if (n < 1) {
        el.style.display = 'none';
      } else {
        el.style.removeProperty('display');
      }
    });
    document.querySelectorAll('[data-cart-empty-state]').forEach(el => {
      el.hidden = n > 0;
    });
  }

  function showToast(msg){
    let t = document.getElementById('azCartToast');
    if(!t){
      t = document.createElement('div');
      t.id='azCartToast';
      t.className='az-cart-toast';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(()=>t.classList.remove('show'),2200);
  }

  function addButton(item){
    const ok = add(item);
    if(!ok) return showToast('قیمت این محصول برای افزودن به سبد مشخص نیست.');
    showToast('✓ محصول به سبد سفارش اضافه شد');
    return true;
  }

  async function syncPrices(){
    if(!state.items.length || state.syncing) return;
    if(!SUPABASE_URL || !ANON_KEY){
      for(const item of state.items){ item.price_missing=true; item.unit_price=0; }
      write();
      return;
    }
    state.syncing = true;
    try{
      const fields = 'id,code,name,img,price,variants,is_active,stock_quantity,stock_tracking_enabled,brand,category_name,cat,discount_type,discount_value,discount_is_active,discount_starts_at,discount_ends_at';
      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      const ids = [...new Set(state.items.map(x => String(x.product_id || '').trim()).filter(x => uuidRe.test(x)))];
      const codes = [...new Set(state.items.map(x => String(x.code || '').trim().toUpperCase()).filter(x => /^[A-Z0-9_-]{1,32}$/.test(x)))];
      const headers = {apikey:ANON_KEY,Authorization:'Bearer '+ANON_KEY};
      const fetchChunk = async (filterKey, values) => {
        const out = [];
        for(let i = 0; i < values.length; i += 100){
          const chunk = values.slice(i, i + 100);
          const qs = new URLSearchParams({select:fields, [filterKey]:'in.('+chunk.join(',')+')', limit:'1000'});
          const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
          const timer = ctrl ? setTimeout(()=>ctrl.abort(), 10000) : null;
          try{
            const r = await fetch(SUPABASE_URL + '/rest/v1/products?' + qs.toString(), {
              headers, cache:'no-store', ...(ctrl ? {signal:ctrl.signal} : {})
            });
            if(!r.ok) throw new Error('catalog '+r.status);
            const data = await r.json();
            if(Array.isArray(data)) out.push(...data);
          } finally { if(timer) clearTimeout(timer); }
        }
        return out;
      };
      const [byIdRows, byCodeRows] = await Promise.all([
        ids.length ? fetchChunk('id', ids) : Promise.resolve([]),
        codes.length ? fetchChunk('code', codes) : Promise.resolve([])
      ]);
      const rows = [...byIdRows, ...byCodeRows];
      const map = new Map(rows.map(x=>[String(x.id),x]));
      const byCode = new Map(rows.map(x=>[String(x.code || '').trim().toUpperCase(),x]).filter(([k])=>k));
      for(const item of state.items){
        const p = map.get(String(item.product_id || '')) || byCode.get(String(item.code || '').trim().toUpperCase());
        if(!p) {
          // Never delete a cart item because of a temporary catalog/API miss.
          // Keep it visible, but never let a stale local price reach checkout.
          item.unavailable = true;
          item.price_missing = false;
          item.unit_price = 0;
          continue;
        }

        // Migrate legacy carts that stored the product code instead of the UUID.
        if(p.id) item.product_id = String(p.id);

        item.unavailable = p.is_active === false;
        item.price_missing = false;
        item.name = p.name || item.name;
        item.code = p.code || item.code;
        item.img = p.img || item.img;

        let unit = Number(p.price || 0);
        item.price_missing = !(unit > 0);
        if(item.variant_label){
          const vs = Array.isArray(p.variants) ? p.variants : [];
          const matchingVariants = vs.filter(v => String(v?.size ?? v?.label ?? v?.name ?? '').trim() === String(item.variant_label).trim());
          const v = matchingVariants.find(v => v?.price != null && Number(v.price) > 0) || matchingVariants[0];
          if(!v){
            item.unavailable = true;
            item.price_missing = false;
            unit = 0;
          } else if(v.price == null || !(Number(v.price) > 0)) {
            item.price_missing = true;
            unit = 0;
          } else {
            unit = Number(v.price);
            item.price_missing = false;
          }
        }
        const now=Date.now();
        const ds= p.discount_starts_at ? new Date(p.discount_starts_at).getTime() : -Infinity;
        const de= p.discount_ends_at ? new Date(p.discount_ends_at).getTime() : Infinity;
        if(!item.price_missing && !item.unavailable && p.discount_is_active && Number(p.discount_value)>0 && now>=ds && now<=de){
          if(p.discount_type==='percentage') unit=Math.max(0,Math.floor(unit*(100-Math.min(100,Math.max(1,Number(p.discount_value))))/100));
          else if(p.discount_type==='fixed') unit=Math.max(0,unit-Number(p.discount_value));
        }
        if(item.price_missing || item.unavailable) item.unit_price=0;
        else if(unit>0) item.unit_price=unit;
      }
      // Keep unavailable items visible instead of silently deleting the cart.
      // They can be re-validated on the next sync/submit.
      write();
    }catch(_){
      // If prices cannot be revalidated, never display/use a stale local price.
      for(const item of state.items){ item.price_missing=true; item.unit_price=0; }
      write();
    }
    finally{ state.syncing=false; }
  }

  async function rpc(params){
    if(!SUPABASE_URL || !ANON_KEY) throw new Error('اتصال فروشگاه در دسترس نیست.');
    try{
      const r=await fetch(SUPABASE_URL+'/rest/v1/rpc/azim_cart_checkout',{
        method:'POST',
        headers:{
          apikey:ANON_KEY,
          Authorization:'Bearer '+ANON_KEY,
          'Content-Type':'application/json'
        },
        body:JSON.stringify(params)
      });
      let data=null;
      try{ data=await r.json(); }catch(_){}
      if(!r.ok){
        const msg = data?.message || data?.error_description || data?.hint || 'خطا در ارتباط با فروشگاه.';
        throw new Error(msg);
      }
      return data;
    }catch(error){
      throw new Error(friendlyError(error,'خطا در ارتباط با فروشگاه.'));
    }
  }

  async function previewCoupon(code,mobile){
    const clean=String(code||'').trim().toUpperCase().replace(/\s+/g,'');
    if(!clean){
      state.couponCode=''; state.coupon=null; return null;
    }
    const data=await rpc({
      p_mode:'preview',
      p_full_name:null,
      p_mobile:String(mobile||'').trim(),
      p_email:null,
      p_address:null,
      p_city:null,
      p_discount_code:clean,
      p_items:state.items.map(x=>({product_id:x.product_id,variant_label:x.variant_label||null,quantity:x.qty}))
    });
    state.couponCode=clean;
    state.coupon=data;
    return data;
  }

  function cartIconSvg(){
    return '<svg class="az-cart-svg" viewBox="0 0 32 32" fill="none" aria-hidden="true"><path class="az-cart-track" d="M5 7h3l2.6 13.1a2.4 2.4 0 0 0 2.35 1.95h10.2a2.4 2.4 0 0 0 2.3-1.7L28 12H9" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 25.5h.01M24 25.5h.01" stroke="currentColor" stroke-width="3.8" stroke-linecap="round"/></svg>';
  }

  function cartNavHtml(){
    return '<a href="cart.html" class="az-cart-link" data-cart-link aria-label="سبد سفارش"><span class="az-cart-icon">'+cartIconSvg()+'</span><span>سبد سفارش</span><b class="az-cart-badge" data-cart-count hidden>۰</b></a>';
  }

  function injectFloatingCart(){
    if(document.querySelector('[data-cart-link]')) return;
    const a=document.createElement('a');
    a.href='cart.html';
    a.className='az-floating-cart';
    a.setAttribute('aria-label','سبد سفارش');
    a.innerHTML='<span class="az-floating-cart-icon">'+cartIconSvg()+'</span><span>سبد سفارش</span><b data-cart-count hidden>۰</b>';
    document.body.appendChild(a);
  }

  function shouldShowFloatingCart(){
    const path=(location.pathname||'').toLowerCase();
    const page=(document.body?.dataset?.page||'').toLowerCase();
    return /product|products|محصول/.test(path) || /product|products|محصول/.test(page);
  }

  function addSharedStyles(){
    if(document.getElementById('az-cart-shared-style')) return;
    const s=document.createElement('style');
    s.id='az-cart-shared-style';
    s.textContent=[
      '.az-cart-link{position:relative;display:inline-flex;align-items:center;gap:7px;padding:8px 12px;border:1px solid rgba(245,185,0,.28);border-radius:11px;background:rgba(245,185,0,.07);color:#ffe585;font:800 12px Vazirmatn,system-ui,sans-serif;white-space:nowrap;transition:.2s ease}',
      '.az-cart-link:hover{border-color:rgba(245,185,0,.65);background:rgba(245,185,0,.14);transform:translateY(-1px)}',
      '.az-cart-icon{display:inline-grid;place-items:center;width:18px;height:18px;flex:0 0 18px;color:currentColor}',
      '.az-cart-svg{width:18px;height:18px;overflow:visible;animation:azCartFloat 2.6s ease-in-out infinite;transform-origin:50% 76%}',
      '.az-cart-svg .az-cart-track{stroke-dasharray:42 160;animation:azCartTrail 2.6s ease-in-out infinite}',
      '.az-cart-icon:hover .az-cart-svg,.az-floating-cart-icon:hover .az-cart-svg{animation:azCartHover .55s ease-in-out both}',
      '@keyframes azCartFloat{0%,100%{transform:translateY(0) rotate(0deg)}48%{transform:translateY(-1px) rotate(-2deg)}58%{transform:translateY(0) rotate(1.5deg)}}',
      '@keyframes azCartTrail{0%,100%{stroke-dashoffset:0;opacity:.9}45%{stroke-dashoffset:-28;opacity:1}70%{stroke-dashoffset:-8;opacity:.9}}',
      '@keyframes azCartHover{0%{transform:rotate(0) scale(1)}35%{transform:rotate(-9deg) scale(1.08)}70%{transform:rotate(7deg) scale(1.08)}100%{transform:rotate(0) scale(1)}}',
      '@media (prefers-reduced-motion:reduce){.az-cart-svg{animation:none!important}.az-cart-svg .az-cart-track{animation:none!important}}',
      '.az-cart-badge{min-width:17px;height:17px;display:inline-flex;align-items:center;justify-content:center;padding:0 4px;border-radius:999px;background:#f5b900;color:#111;font-size:10px;font-weight:900;line-height:1;box-sizing:border-box;box-shadow:0 1px 3px rgba(0,0,0,.35)}',
      '.az-cart-badge[hidden]{display:none!important}',
      '.az-floating-cart{position:fixed;left:16px;bottom:18px;z-index:90;display:inline-flex;align-items:center;gap:8px;padding:10px 13px;border:1px solid rgba(245,185,0,.45);border-radius:14px;background:rgba(12,16,13,.94);box-shadow:0 14px 34px rgba(0,0,0,.42);color:#fff;text-decoration:none;font:800 12px Vazirmatn,system-ui,sans-serif;backdrop-filter:blur(12px)}',
      '.az-floating-cart:hover{border-color:#ffd84f;box-shadow:0 16px 38px rgba(0,0,0,.48),0 0 18px rgba(245,185,0,.16)}',
      '.az-floating-cart-icon{display:inline-grid;place-items:center;width:18px;height:18px}.az-floating-cart b{min-width:20px;height:20px;display:grid;place-items:center;border-radius:999px;background:#f5b900;color:#111;font-size:10px}',
      '.az-cart-toast{position:fixed;right:50%;bottom:24px;transform:translate(50%,120px);opacity:0;z-index:200;padding:11px 16px;border:1px solid rgba(245,185,0,.46);border-radius:12px;background:#121713;color:#fff;box-shadow:0 16px 40px rgba(0,0,0,.5);font:800 12px Vazirmatn,system-ui,sans-serif;transition:.28s ease}.az-cart-toast.show{transform:translate(50%,0);opacity:1}'
    ].join('');
    document.head.appendChild(s);
  }

  function initShared(){
    read();
    addSharedStyles();
    if(shouldShowFloatingCart()) injectFloatingCart();
    updateBadges();
    window.addEventListener('storage',()=>{read();updateBadges();});
    window.addEventListener('pageshow',()=>{refresh();});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden) refresh();});
  }

  // Read the cart immediately so pages that render inline before DOMContentLoaded
  // see the persisted cart instead of an empty initial state.
  read();

  window.AZIM_CART = {
    add:addButton, remove, update, clear, count, items:()=>refresh().slice(), refresh, subtotal,
    syncPrices, previewCoupon, showToast, format:money, raw:state, cartNavHtml
  };

  if(document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded',initShared);
  }else{
    initShared();
  }
})();