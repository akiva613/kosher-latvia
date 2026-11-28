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
})();
