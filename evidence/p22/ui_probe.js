JSON.stringify({
  status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim(),
  rev: document.body.innerText.match(/rev\s*\d+/)?.[0],
  preview: (()=>{const i=document.querySelector('[data-testid="preview-stage"] img');return i?{src:i.getAttribute('src'),loaded:i.complete&&i.naturalWidth>0,nw:i.naturalWidth,nh:i.naturalHeight}:null})(),
  clips: [...document.querySelectorAll('[data-clip-id]')].map(e=>{const r=e.getBoundingClientRect();return {id:e.dataset.clipId,track:e.closest('[data-track-id]')?.getAttribute('data-track-id'),x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),left:e.style.left,width:e.style.width}}),
  buttons: [...document.querySelectorAll('button')].map(b=>{const r=b.getBoundingClientRect();return {text:b.innerText.replace(/\s+/g,' ').trim().slice(0,40),tid:b.getAttribute('data-testid'),icon:b.getAttribute('data-play-icon'),x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),disabled:b.disabled,visible:r.width>0&&r.height>0}}).filter(b=>b.visible),
  selects: [...document.querySelectorAll('select')].map(s=>{const r=s.getBoundingClientRect();return {val:s.value,label:s.getAttribute('aria-label')||s.name||'',x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),visible:r.width>0&&r.height>0}}).filter(s=>s.visible)
})
