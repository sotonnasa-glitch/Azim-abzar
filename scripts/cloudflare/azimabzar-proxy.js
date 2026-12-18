addEventListener('fetch', event => event.respondWith(handle(event.request)));

async function handle(request){
  const incoming=new URL(request.url);
  const requestPath=decodeURIComponent(incoming.pathname||'/');

  const blocked = [
    /^\/(?:audit|database|supabase|src|scripts|tools)(?:\/|$)/i,
    /^\/(?:server\.js|worker\.js|wrangler\.jsonc|\.assetsignore|\.gitignore|package(?:-lock)?\.json)$/i,
    /^\/(?:HANDOVER|DEPLOYMENT_FA|TRANSFER_READY_FA|AI_AUDIT[^/]*?)\.md$/i,
    /\.(?:sql|b64|zip|pem|key)$/i,
    /(?:^|\/)\.env(?:\.|$)/i,
    /^\/catalog_site_mapping_908\/(?:hq-image-match-manifest\.json|product_sizes\.json|products\.jsonl|.*\.b64|.*\.zip)$/i
  ];

  if(blocked.some(pattern=>pattern.test(requestPath))){
    return new Response('Not found',{status:404,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
  }

  const cdnPinned={
    '/':'/index.html',
    '/index.html':'/index.html',
    '/azim-motion.js':'/azim-motion.js',
    '/products-v4.html':'/products-v4.html',
    '/products-v4':'/products-v4.html',
    '/cart.html':'/cart.html',
    '/cart':'/cart.html',
    '/azim-cart.js':'/azim-cart.js',
    '/supabase-config.js':'/supabase-config.js',
    '/azim-product-ai.js':'/azim-product-ai.js',
    '/assets/homepage/azim-hero-optimized.mp4':'/assets/homepage/azim-hero-optimized.mp4',
    "/products.html":"/products.html",
    "/products2.html":"/products2.html",
    "/products-v2.html":"/products-v2.html",
    "/products-v3.html":"/products-v3.html",
    "/products-v5.html":"/products-v5.html",
    "/contact.html":"/contact.html",
    "/order-status.html":"/order-status.html",
    "/ai.html":"/ai.html",
    "/admin.html":"/admin.html",
    "/admin-app.js":"/admin-app.js",
    "/admin-modern.css":"/admin-modern.css",
    "/privacy.html":"/privacy.html",
    "/terms.html":"/terms.html",
    "/payment-callback.html":"/payment-callback.html",
    "/404.html":"/404.html",
    "/wishlist.html":"/wishlist.html",
    "/azim-product-ai.css":"/azim-product-ai.css",
    "/azim-ai-widget.js":"/azim-ai-widget.js",
    "/azim-live-content.js":"/azim-live-content.js",
    "/azim-order-tracking-inline.js":"/azim-order-tracking-inline.js",
    "/azim-home-categories.css":"/azim-home-categories.css",
    "/azim-home-categories.js":"/azim-home-categories.js",
    "/azim-site-mode.js":"/azim-site-mode.js",
    "/azim-home-copy.js":"/azim-home-copy.js",
    "/azim-home-gallery.js":"/azim-home-gallery.js",
    "/azim-footer.css":"/azim-footer.css"
  };

  if(cdnPinned[requestPath]){
    try{
      const raw='https://raw.githubusercontent.com/sotonnasa-glitch/Azim-abzar/main'+cdnPinned[requestPath];
      const hotfix=await fetch(raw,{redirect:'manual'});
      if(hotfix.ok){
        const h=new Headers(hotfix.headers);
        h.delete('content-security-policy');
        h.delete('content-security-policy-report-only');
        h.delete('content-disposition');
        h.set('content-security-policy',"default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.supabase.co; connect-src 'self' https://*.supabase.co;");
        h.set('content-security-policy-report-only',"default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.supabase.co; connect-src 'self' https://*.supabase.co; script-src-attr 'none';");
        h.set('x-frame-options','DENY');
        h.set('permissions-policy','camera=(), microphone=(), geolocation=(), payment=()');
        const isJs=requestPath.endsWith('.js');
        const isCss=requestPath.endsWith('.css');
        const isVideo=/\.(?:mp4|webm|m4v)$/i.test(requestPath);
        h.set('content-type',isJs?'application/javascript; charset=utf-8':isCss?'text/css; charset=utf-8':isVideo?'video/mp4':'text/html; charset=utf-8');
        h.set('cache-control',isVideo?'public, max-age=31536000, immutable':'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
        h.delete('pragma'); h.delete('expires');
        h.set('x-content-type-options','nosniff');
        return new Response(hotfix.body,{status:hotfix.status,statusText:hotfix.statusText,headers:h});
      }
    }catch(_){}
  }

  const target=new URL(request.url);
  target.protocol='https:';
  target.hostname='azimabzar.tekvixs-shop.workers.dev';
  const upstreamRequest=new Request(target.toString(),request);
  upstreamRequest.headers.set('x-forwarded-host',incoming.host);
  upstreamRequest.headers.set('x-forwarded-proto',incoming.protocol.replace(':',''));

  const method=request.method.toUpperCase();
  const isHtml=requestPath==='/'||/\.html?$/i.test(requestPath);
  const isJson=/\.json$/i.test(requestPath);
  const isStatic=/\.(?:js|css|svg|png|jpe?g|webp|gif|ico|woff2?|ttf|json)$/i.test(requestPath);
  const canCache=(method==='GET'||method==='HEAD')&&!request.headers.has('authorization');

  let upstream;
  try{
    if(canCache&&isStatic){
      const ttl=isJson?3600:86400;
      upstream=await fetch(upstreamRequest,{redirect:'manual',cf:{cacheEverything:true,cacheTtl:ttl,cacheTtlByStatus:{'200-299':ttl,'404':1,'500-599':0}}});
    }else if(canCache&&isHtml){
      upstream=await fetch(upstreamRequest,{redirect:'manual',cf:{cacheEverything:true,cacheTtl:60,cacheTtlByStatus:{'200-299':60,'404':1,'500-599':0}}});
    }else{
      upstream=await fetch(upstreamRequest,{redirect:'manual'});
    }
  }catch(_){
    return new Response('Upstream unavailable',{status:502,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
  }

  const h=new Headers(upstream.headers);
  const location=h.get('location');
  if(location){
    try{
      const u=new URL(location,target);
      if(u.hostname==='azimabzar.tekvixs-shop.workers.dev'){
        u.hostname=incoming.hostname;
        u.protocol=incoming.protocol;
        h.set('location',u.toString());
      }
    }catch(_){}
  }

  if(/\.(?:mp4|webm|m4v)$/i.test(requestPath)){
    h.set('cache-control','public, max-age=31536000, immutable');
    h.delete('pragma'); h.delete('expires');
  }else if(isHtml){
    h.set('cache-control','public, max-age=60, stale-while-revalidate=300');
    h.delete('pragma'); h.delete('expires');
  }else if(isJson){
    h.set('cache-control','public, max-age=300, stale-while-revalidate=3600');
    h.delete('pragma'); h.delete('expires');
  }

  return new Response(upstream.body,{status:upstream.status,statusText:upstream.statusText,headers:h});
}
