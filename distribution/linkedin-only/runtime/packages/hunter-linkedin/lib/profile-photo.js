import jpeg from 'jpeg-js';
import {canonicalLinkedInProfileUrl} from './profile-url.js';

// Serialized by OpenCLI. Only the verified name's own top card is eligible.
export function inspectPortrait(expected, name, reveal) {
  const normalize = value => String(value ?? '').normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase();
  if (location.origin !== 'https://www.linkedin.com' ||
      decodeURIComponent(location.pathname).replace(/\/$/,'').toLowerCase() !== expected) return {wrongPage:true,reason:'portrait_route_mismatch'};
  const heading=document.querySelector('main h1, main h2');
  if(!normalize(heading?.innerText))return {unavailable:true,reason:'portrait_heading_unobserved'};
  if(normalize(heading.innerText)!==normalize(name))return {wrongPage:true,reason:'portrait_name_mismatch'};
  const card=heading.closest('section,[data-view-name="profile-top-card"],.pv-top-card');
  if(!card)return {unavailable:true,reason:'top_card_missing'};
  const selector='[componentkey="topcard-logo-image-referencekey"],.pv-top-card-profile-picture__image,.pv-top-card-profile-picture__container,[data-view-name="profile-top-card-profile-photo"]';
  const owner=normalize(name);
  const candidates=[...card.querySelectorAll('img')].filter(img=>{
    const alt=normalize(img.alt);
    const control=img.closest(selector);
    if(!control && ![owner,owner+"'s profile photo",owner+"'s profile picture",'profile photo of '+owner,'profile picture of '+owner].includes(alt))return false;
    const link=img.closest('a[href]');
    if(!link)return true;
    if(link.origin!==location.origin)return false;
    const target=decodeURIComponent(link.pathname).replace(/\/$/,'').toLowerCase();
    return target===expected || target.startsWith(expected+'/') || (target==='' && !!control);
  });
  if(!candidates.length)return {unavailable:true,reason:'no_portrait_observed'};
  // Lazy portraits may never start loading while the top card is off-screen.
  if(reveal && candidates.length===1 && !candidates[0].naturalWidth &&
      !/ghost[-_]person/.test(candidates[0].className)){
    candidates[0].scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
  }
  const real=candidates.filter(img=>{
    if(!img.complete || !img.naturalWidth || !img.getClientRects().length)return false;
    const src=new URL(img.currentSrc || img.src,location.href);
    return src.protocol==='https:' && src.hostname==='media.licdn.com' && /profile-(display|framed)photo/i.test(src.pathname);
  });
  if(real.length!==1){
    if(!real.length && candidates.some(img=>img.closest(selector) && /ghost[-_]person/.test(img.className)))return {defaultPhoto:true};
    return {unavailable:true,reason:candidates.some(img=>!img.complete||!img.naturalWidth)?'image_not_loaded':'identity_unverified'};
  }
  const img=real[0];
  if(reveal)img.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
  const {x,y,width,height}=img.getBoundingClientRect();
  if(x<0 || y<0 || width<48 || height<48 || x+width>innerWidth || y+height>innerHeight)return null;
  // Sample the centre and corners to reject an overlay covering the portrait.
  for(const [dx,dy] of [[.5,.5],[.22,.22],[.78,.22],[.22,.78],[.78,.78]]){
    const hit=document.elementFromPoint(x+width*dx,y+height*dy);
    if(hit!==img && !img.parentElement?.contains(hit))return null;
  }
  return {x,y,width,height,viewportWidth:innerWidth,viewportHeight:innerHeight,src:img.currentSrc};
}

// Crop in Node so screenshot bytes never return through the browser bridge.
export function cropPortrait(base64, rect) {
  if (typeof base64 !== 'string' || base64.length > 750000 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const bytes=Buffer.from(base64,'base64');
  if (bytes.subarray(0,3).toString('hex')!=='ffd8ff') return null;
  const {width,height,data}=jpeg.decode(bytes,{useTArray:true,maxResolutionInMP:12,maxMemoryUsageInMB:96});
  const sx=width/rect.viewportWidth, sy=height/rect.viewportHeight;
  if(!Number.isFinite(sx) || !Number.isFinite(sy) || sx<=0 || sy<=0 || Math.abs(sx-sy)>.03 ||
      rect.x<0 || rect.y<0 || rect.width<=0 || rect.height<=0 ||
      (rect.x+rect.width)*sx>width || (rect.y+rect.height)*sy>height) return null;
  const size=192;
  const cropped=Buffer.alloc(size*size*4);
  for(let y=0;y<size;y++){
    const sourceY=Math.floor((rect.y+(y+.5)*rect.height/size)*sy);
    for(let x=0;x<size;x++){
      const sourceX=Math.floor((rect.x+(x+.5)*rect.width/size)*sx);
      const sourceOffset=(sourceY*width+sourceX)*4;
      cropped.set(data.subarray(sourceOffset,sourceOffset+4),(y*size+x)*4);
    }
  }
  return 'data:image/jpeg;base64,'+Buffer.from(jpeg.encode({width:size,height:size,data:cropped},85).data).toString('base64');
}

export async function captureProfilePhoto(page,url,name) {
  const identity=canonicalLinkedInProfileUrl(url);
  if(!identity)return {status:'unavailable'};
  const path=identity.slice('linkedin.com'.length);
  const unavailable={status:'unavailable',profile_url:url};
  if(typeof page.screenshot!=='function')return {...unavailable,reason:'screenshot_unsupported'};
  const inspect=reveal=>page.evaluate(inspectPortrait,path,name,reveal);
  const check=state=>{
    if(state?.wrongPage)throw Object.assign(Error(state.reason ?? 'Portrait identity changed'),{code:'profile_identity_mismatch'});
  };
  async function step(stage, run) {
    try {return await run();}
    catch(error) {
      const enriched=new Error(error.message,{cause:error});
      enriched.code=error.code;
      enriched.details={...error.details,portrait_stage:stage};
      throw enriched;
    }
  }
  let before=await step('locate',()=>inspect(true));
  check(before);
  for(const ms of [250,500]){
    if(before?.reason!=='image_not_loaded')break;
    await new Promise(resolve=>setTimeout(resolve,ms));
    before=await step('locate',()=>inspect(false));
    check(before);
  }
  if(before?.defaultPhoto)return {status:'default_photo',profile_url:url};
  if(!before || before.unavailable)return {...unavailable,reason:before?.reason||'portrait_not_visible'};
  // A compact screenshot bounds the local decoding cost.
  const screenshot=await step('capture',()=>page.screenshot({format:'jpeg',quality:65}));
  const after=await step('recheck',()=>inspect(false));
  check(after);
  if(!after || JSON.stringify(before)!==JSON.stringify(after) || typeof screenshot!=='string' || screenshot.length>750000)return {...unavailable,reason:'screenshot_unverified'};
  let dataUrl;
  try{dataUrl=cropPortrait(screenshot,after);}catch{return {...unavailable,reason:'crop_failed'};}
  if(typeof dataUrl!=='string' || !dataUrl.startsWith('data:image/jpeg;base64,') || dataUrl.length>400000)return {...unavailable,reason:'crop_failed'};
  return {status:'available',verified:true,profile_url:url,dataUrl};
}
