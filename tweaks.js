(function(){
  // 1. fade images in when they finish loading, so they never pop in half-drawn
  function mark(img){ img.classList.add('ld'); }
  document.addEventListener('load', function(e){
    var t=e.target;
    if(t && t.tagName==='IMG') mark(t);
  }, true);
  document.addEventListener('DOMContentLoaded', function(){
    Array.prototype.forEach.call(document.images, function(im){ if(im.complete && im.naturalWidth) mark(im); });
    // 2. surface the Kosher Store page, which had no link from the home page
    try {
      var nav=document.getElementById('pv-nav')||document.querySelector('.topbar');
      if(nav && !document.querySelector('.kl-store-link') && !document.documentElement.hasAttribute('data-page')){
        var lang=(document.documentElement.lang||'en').slice(0,2);
        var label={he:'בחנות הכשרה',en:'Kosher Store',ru:'В кошерном магазине'}[lang]||'Kosher Store';
        var a=document.createElement('a');
        a.className='kl-store-link'; a.href='store.html'; a.textContent='🏪 '+label;
        nav.appendChild(a);
      }
    } catch(err){}
  });

  // 3. short note under the product image, in the current language
  function revText(p){
    var r=p&&p.review; if(!r) return '';
    if(typeof r==='string') return r;
    var lang=(document.documentElement.lang||'en').slice(0,2);
    return r[lang]||r.he||r.en||r.ru||'';
  }
  function applyReview(){
    var img=document.getElementById('m-img');
    if(!img) return;
    var src=img.getAttribute('src')||'';
    if(!src) return;
    var D=window.KOSHER_DATA||{products:[]};
    var p=(D.products||[]).filter(function(x){return x.img&&src.indexOf(x.img)>=0})[0];
    var host=img.parentNode; if(!host) return;
    var old=host.querySelector('.kl-review'); if(old) old.remove();
    var txt=p?revText(p):'';
    if(!txt) return;
    var d=document.createElement('div');
    d.className='kl-review'; d.textContent=txt;
    host.appendChild(d);
  }
  var lastSrc='';
  setInterval(function(){
    var img=document.getElementById('m-img');
    if(img && img.getAttribute('src')!==lastSrc){ lastSrc=img.getAttribute('src'); setTimeout(applyReview,80); }
  },400);

  // 4. hide only the Kosher Store chip in the always-visible bottom bar
  function hideStoreChip(){
    var labels=['kosher store','\u05d4\u05d7\u05e0\u05d5\u05ea \u05d4\u05db\u05e9\u05e8\u05d4','\u05d1\u05d7\u05e0\u05d5\u05ea \u05d4\u05db\u05e9\u05e8\u05d4','\u043a\u043e\u0448\u0435\u0440\u043d'];
    // only the chip and its show-products button, never the card title
    Array.prototype.forEach.call(document.querySelectorAll('.promo-chip, .promo-show'),function(a){
      var tx=(a.textContent||'').toLowerCase();
      var hit=false;
      for(var k=0;k<labels.length;k++){ if(tx.indexOf(labels[k])>=0){ hit=true; break } }
      if(hit) a.style.display='none';
    });
  }
  function chipsReady(){ document.body.classList.add('kl-chips'); }
  function chipPass(){ hideStoreChip(); chipsReady(); }
  document.addEventListener('DOMContentLoaded', chipPass);
  setTimeout(chipPass, 400);
  setTimeout(chipPass, 1500);
  setInterval(hideStoreChip, 900);

  /* 5. strip emoji from every text node, so the graphic language stays uniform */
  var EMOJI = /[\u{1F000}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{2190}-\u{21FF}\u{2B50}\u{2705}\u{274C}]/gu;
  function stripEmoji(root){
    if(!root) return;
    var walker=document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var n, changed=false;
    while((n=walker.nextNode())){
      var pe0=n.parentElement;
      if(pe0 && pe0.closest && pe0.closest('#cats,.pv-tiles')) continue;
      if(EMOJI.test(n.nodeValue)){
        n.nodeValue=n.nodeValue.replace(EMOJI,'').replace(/[ \t]{2,}/g,' ').trim();
        changed=true;
      }
    }
    if(changed){
      Array.prototype.forEach.call(root.querySelectorAll('[aria-hidden="true"],.pv-h-ic'),function(el){
        var tag=(el.tagName||'').toLowerCase();
        if(tag==='svg'||tag==='img'||tag==='path') return;
        if(!el.textContent.trim() && !el.querySelector('svg,img')) el.style.display='none';
      });
    }
  }
  document.addEventListener('DOMContentLoaded', function(){ stripEmoji(document.body); });
  var mo=new MutationObserver(function(){ clearTimeout(mo._t); mo._t=setTimeout(function(){ stripEmoji(document.body) },120) });
  document.addEventListener('DOMContentLoaded', function(){ mo.observe(document.body,{childList:true,subtree:true}) });

  /* 6. suggestions while typing: product name plus the store it is sold in */
  function suggestInit(){
    var q=document.getElementById('q');
    if(!q || q.dataset.klSug) return;
    q.dataset.klSug='1';
    var box=document.createElement('div'); box.className='kl-sug'; box.style.display='none';
    document.body.appendChild(box);
    function close(){ box.style.display='none' }
    function place(){
      var r=q.getBoundingClientRect();
      box.style.left=(r.left+window.scrollX)+'px';
      box.style.top=(r.bottom+window.scrollY+4)+'px';
      box.style.width=Math.max(r.width,240)+'px';
    }
    function items(term){
      var D=window.KOSHER_DATA||{products:[]};
      var t=term.trim().toLowerCase();
      if(t.length<2) return [];
      var out=[];
      (D.products||[]).forEach(function(p){
        if(p.outOfStock) return;
        var nm=(p.he&&p.he.name)||(p.en&&p.en.name)||'';
        var en=(p.en&&p.en.name)||'';
        var ru=(p.ru&&p.ru.name)||'';
        var hay=(nm+' '+en+' '+ru+' '+(p.brand||'')).toLowerCase();
        if(hay.indexOf(t)>=0) out.push({name:nm||en, store:(p.stores||[])[0]||'', id:p.id});
      });
      return out.slice(0,8);
    }
    function show(){
      var list=items(q.value);
      if(!list.length){ close(); return }
      box.innerHTML=list.map(function(x){
        return '<div data-v="'+String(x.name).replace(/"/g,'&quot;')+'"><span>'+x.name+'</span><small>'+(x.store||'')+'</small></div>';
      }).join('');
      Array.prototype.forEach.call(box.querySelectorAll('div'),function(d){
        d.addEventListener('mousedown',function(e){
          e.preventDefault();
          q.value=d.getAttribute('data-v');
          q.dispatchEvent(new Event('input',{bubbles:true}));
          close();
        });
      });
      place(); box.style.display='block';
    }
    q.addEventListener('input',show);
    q.addEventListener('focus',show);
    q.addEventListener('blur',function(){ setTimeout(close,150) });
    window.addEventListener('resize',function(){ if(box.style.display==='block') place() });
  }
  document.addEventListener('DOMContentLoaded', function(){ setTimeout(suggestInit,400) });

  // keep the bottom-bar line icons visible
  function fixNavIcons(){
    Array.prototype.forEach.call(document.querySelectorAll('#pv-nav svg,.pv-nav svg'),function(s){ s.style.display='' });
    Array.prototype.forEach.call(document.querySelectorAll('#cats svg,.pv-tiles svg'),function(s){ s.style.display='' });
  }
  document.addEventListener('DOMContentLoaded', fixNavIcons);
  setTimeout(fixNavIcons, 800);
  setTimeout(fixNavIcons, 2000);

  function fixStoreTitle(){
    Array.prototype.forEach.call(document.querySelectorAll('.promo a, .promo h3, .promo b, .promo span'),function(el){
      if(el.classList.contains('promo-chip')) return;
      if(el.style && el.style.display==='none') el.style.display='';
    });
  }
  document.addEventListener('DOMContentLoaded', fixStoreTitle);
  setTimeout(fixStoreTitle, 900);
  setTimeout(fixStoreTitle, 2200);
})();
