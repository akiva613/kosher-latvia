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

  // 4. drop the Kosher Store card from the pinned promo row
  function stripStorePromo(){
    var box=document.getElementById('promo-items');
    if(!box) return;
    Array.prototype.forEach.call(box.querySelectorAll('li'),function(li){
      var tx=li.textContent||'';
      if(/Kosher Store|החנות הכשרה|Dzirnavu/i.test(tx)) li.remove();
    });
  }
  document.addEventListener('DOMContentLoaded', stripStorePromo);
  setInterval(stripStorePromo, 900);
})();
