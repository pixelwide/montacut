JSON.stringify({
  status: document.querySelector('[data-testid="status-banner"]')?.textContent?.trim() ?? null,
  revText: document.body.innerText.match(/rev\s*\d+/)?.[0] ?? null,
  assetCount: document.querySelectorAll('[data-testid="asset-card"]').length,
  assets: [...document.querySelectorAll('[data-testid="asset-card"]')].map(e => ({id:e.dataset.assetId,text:e.innerText.replace(/\s+/g,' ').trim().slice(0,100),thumbLoaded:(()=>{const i=e.querySelector('img'); return i?i.complete&&i.naturalWidth>0:false;})()})),
  clips: [...document.querySelectorAll('[data-clip-id]')].map(e => {
    const strip=e.querySelector('[data-testid="clip-filmstrip"]');
    const imgs=strip?[...strip.querySelectorAll('img')]:[];
    return {id:e.dataset.clipId,track:e.closest('[data-track-id]')?.getAttribute('data-track-id')??null,left:e.style.left,width:e.style.width,top:e.style.top,filmstrip:!!strip,thumbCount:strip?Number(strip.getAttribute('data-thumb-count')||0):0,thumbsLoaded:imgs.filter(i=>i.complete&&i.naturalWidth>0).length,waveform:!!e.querySelector('[data-testid="clip-waveform"]'),label:e.innerText.replace(/\s+/g,' ').trim().slice(0,80)};
  }),
  previewImg: (()=>{const i=document.querySelector('[data-testid="preview-stage"] img');return i?{src:i.getAttribute('src'),loaded:i.complete&&i.naturalWidth>0,nw:i.naturalWidth,nh:i.naturalHeight}:null;})(),
  bodyHead: document.body.innerText.slice(0,160).replace(/\s+/g,' '),
  rects: (()=>{const r=e=>{if(!e)return null;const b=e.getBoundingClientRect();return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}};return {mediaBin:r(document.querySelector('[data-testid="media-bin"]')),timeline:r(document.querySelector('[data-testid="timeline-panel"]')),tracks:[...document.querySelectorAll('[data-track-id]')].map(e=>({id:e.getAttribute('data-track-id'),kind:e.getAttribute('data-track-kind'),...r(e)})),saveBtn:r([...document.querySelectorAll('button')].find(b=>b.textContent.includes('저장'))),exportBtn:r([...document.querySelectorAll('button')].find(b=>b.textContent.includes('출력'))),playBtn:r(document.querySelector('[data-testid="play-btn"], button[data-play-icon]'))};})()
})
