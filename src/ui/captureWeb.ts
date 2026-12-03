/** Browser rasterization of the mounted canvas. No result components are re-rendered. */
export async function captureWebCanvas(source: HTMLElement, outputWidth?: number): Promise<string> {
  const rect = source.getBoundingClientRect();
  if (!rect.width || !rect.height) throw new Error('Canvas is not visible');
  const clone = source.cloneNode(true) as HTMLElement;
  const originals = [source,...Array.from(source.querySelectorAll<HTMLElement>('*'))];
  const copies = [clone,...Array.from(clone.querySelectorAll<HTMLElement>('*'))];
  const resources = new Map<string,Promise<string>>();
  const inline = (url: string) => {
    if (url.startsWith('data:')) return Promise.resolve(url);
    let pending = resources.get(url);
    if (!pending) {
      pending = fetch(url).then(response => {
        if (!response.ok) throw new Error('Could not load image resource');
        return response.blob();
      }).then(blob => new Promise<string>((resolve,reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not encode resource'));
        reader.readAsDataURL(blob);
      }));
      resources.set(url,pending);
    }
    return pending;
  };
  const replaceUrls = async (css: string) => {
    const urls = [...css.matchAll(/url\(["']?([^"')]+)["']?\)/g)];
    for (const match of urls) css = css.replace(match[0],`url("${await inline(match[1])}")`);
    return css;
  };
  const pending: Promise<void>[] = [];
  // This entire traversal runs synchronously at the click. All animated transforms
  // and opacity values are frozen before resource loading or image decoding awaits.
  originals.forEach((element,index) => {
    const copy = copies[index];
    const computed = getComputedStyle(element);
    for (const property of Array.from(computed)) copy.style.setProperty(property,computed.getPropertyValue(property));
    copy.style.animation = 'none'; copy.style.transition = 'none';
    copy.style.pointerEvents = 'none';
    copy.removeAttribute('id'); copy.removeAttribute('class');
    const background = computed.backgroundImage;
    if (background.includes('url(')) pending.push(replaceUrls(background).then(value => { copy.style.backgroundImage=value; }));
    if (element instanceof HTMLImageElement) {
      if (!element.complete || !element.naturalWidth) throw new Error('Artwork is still loading. Retry capture.');
      const image = copy as HTMLImageElement;
      image.removeAttribute('srcset'); image.removeAttribute('loading');
      pending.push(inline(element.currentSrc || element.src).then(uri => { image.src=uri; }));
    }
  });
  clone.querySelectorAll<HTMLElement>('[data-testid="result-share-control"],[data-testid="capture-hidden"]').forEach(element => { element.style.opacity='0'; });
  // Computed logical insets would otherwise reapply the desktop letterbox offset
  // after left/top are reset, moving the snapshot entirely outside its SVG viewport.
  for (const property of ['inset-inline','inset-block','inset-inline-start','inset-inline-end','inset-block-start','inset-block-end']) clone.style.removeProperty(property);
  // A nested export layer inherits the canvas scale from its ancestors. Restore that
  // scale explicitly because the clone is detached from those ancestors.
  const width=source.offsetWidth, height=source.offsetHeight;
  Object.assign(clone.style,{position:'relative',left:'0px',top:'0px',right:'auto',bottom:'auto',margin:'0px',width:`${width}px`,height:`${height}px`,transform:`scale(${rect.width/width},${rect.height/height})`,transformOrigin:'top left',overflow:'hidden'});
  // SVG images cannot fetch external fonts: embed the app's already-selected font.
  const faces: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules=sheet.cssRules; } catch { continue; }
    for (const rule of Array.from(rules)) if (rule instanceof CSSFontFaceRule && rule.style.fontFamily.includes('PressStart2P')) faces.push(rule.cssText);
  }
  const fontCSS = Promise.all(faces.map(replaceUrls));
  await Promise.all(pending);
  const fonts = await fontCSS;
  if (!fonts.length) throw new Error('Pixel font is unavailable');
  const style = document.createElement('style'); style.textContent=fonts.join('\n'); clone.prepend(style);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${rect.width}" height="${rect.height}"><foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(clone)}</foreignObject></svg>`;
  const bitmap = new window.Image();
  await new Promise<void>((resolve,reject) => {
    const timeout=setTimeout(()=>reject(new Error('PNG rendering timed out')),15000);
    bitmap.onload=()=>{clearTimeout(timeout);resolve();}; bitmap.onerror=()=>{clearTimeout(timeout);reject(new Error('Could not render PNG'));};
    bitmap.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  });
  const canvas=document.createElement('canvas');
  const ratio=outputWidth ? outputWidth/rect.width : window.devicePixelRatio || 1;
  canvas.width=Math.round(rect.width*ratio); canvas.height=Math.round(rect.height*ratio);
  const context=canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  context.imageSmoothingEnabled=false;
  context.drawImage(bitmap,0,0,canvas.width,canvas.height);
  if (!context.getImageData(0,0,1,1).data[3] && !context.getImageData(Math.floor(canvas.width/2),Math.floor(canvas.height/2),1,1).data[3]) throw new Error('Canvas snapshot is empty');
  return canvas.toDataURL('image/png');
}
