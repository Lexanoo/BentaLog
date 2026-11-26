/* Product photos: shrinking a picture on the device, the photo box in the product form, and the thumbnails
   shown on Sell, the cart, Inventory, stock cards, Receive stock and Search.
   A picture is only uploaded when the product is saved (api.uploadPhoto), so closing the form leaves nothing behind.
   Products without a photo get a coloured tile with their initials, so a grid with some photos still lines up. */

const PHOTO_MAX = 800;              // longest side, in pixels: sharp on phones, small enough to load fast
const PHOTO_IN_MAX = 25 * 1048576;  // refuse anything bigger than 25 MB before trying to open it

/* does the open business use photos at all? Screens only make room for pictures when it does */
const usesPhotos = () => products().some(p => p.photo);
const nameHue = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

/* a product's picture, or its initials on a coloured tile. size: '' (fills its box), 'sm', 'lg', 'pal' */
function pimg(p, size = ''){
  const cls = 'pimg' + (size ? ' pimg-' + size : ''), ini = esc(initials(p.name)), hue = nameHue(p.name);
  return p.photo
    ? `<img class="${cls}" src="${esc(p.photo)}" alt="" loading="lazy" decoding="async" data-ini="${ini}" data-h="${hue}">`
    : `<span class="${cls} ph" style="--h:${hue}" aria-hidden="true">${ini}</span>`;
}
/* a photo that can't load (deleted, offline) turns into the initials tile instead of a broken image */
document.addEventListener('error', e => {
  const t = e.target;
  if (t.tagName!=='IMG' || !t.classList.contains('pimg')) return;
  const s = document.createElement('span');
  s.className = t.className + ' ph'; s.style.setProperty('--h', t.dataset.h || 0); s.setAttribute('aria-hidden', 'true'); s.textContent = t.dataset.ini || '';
  t.replaceWith(s);
}, true);

/* Shrinks a picture to at most PHOTO_MAX pixels and re-encodes it (WebP, or JPEG where the browser can't make WebP).
   Re-encoding also drops the camera's hidden details (location, device) before anything leaves the phone. */
async function shrinkPhoto(file){
  if (!file || !/^image\//.test(file.type)) throw new Error('Choose a picture file, like a JPG, PNG or WebP.');
  if (file.size > PHOTO_IN_MAX) throw new Error('That picture is too large (over 25 MB). Choose a smaller one.');
  let src;
  try { src = await createImageBitmap(file, {imageOrientation:'from-image'}); }
  catch (e) {   // older Safari: let an <img> decode it
    src = await new Promise((ok, bad) => { const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); ok(img); };
      img.onerror = () => { URL.revokeObjectURL(url); bad(new Error('That picture couldn’t be opened. Try a JPG or PNG.')); };
      img.src = url; });
  }
  const w = src.width, h = src.height, s = Math.min(1, PHOTO_MAX / Math.max(w, h));
  if (!(w > 0 && h > 0)) throw new Error('That picture couldn’t be opened. Try a JPG or PNG.');
  const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);   // transparent PNGs get a white background
  x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height);
  if (src.close) src.close();
  const enc = (type, q) => new Promise(ok => c.toBlob(ok, type, q));
  let blob = await enc('image/webp', .82);
  if (!blob || blob.type!=='image/webp') blob = await enc('image/jpeg', .85);
  if (!blob) throw new Error('That picture couldn’t be prepared. Try another one.');
  return blob;
}

/* ---------- the photo box in the product form ---------- */
/* state.modal.photo: undefined = unchanged, null = removed, {blob, url} = a new picture waiting to be uploaded on save */
function formPhoto(){
  const mo = state.modal, p = mo.id ? findProduct(mo.id) : null;
  if (mo.photo!==undefined) return mo.photo;
  return p && p.photo ? {url:p.photo} : null;
}
function photoEditor(){
  if (!api.photosOn()) return `<div class="ph-drop off"><span class="ph-ic">${icon('camera')}</span><small>Photos need Supabase Storage (README → Product photos)</small></div>`;
  const ph = formPhoto();
  if (ph) return `<div class="ph-prev"><img src="${esc(ph.url)}" alt="Product photo"></div>
    <div class="ph-acts"><button type="button" class="btn sm" data-act="pickPhoto">Change</button><button type="button" class="btn sm ghost" data-act="rmPhoto">Remove</button></div>`;
  return `<button type="button" class="ph-drop" data-act="pickPhoto" aria-label="Add a photo"><span class="ph-ic">${icon('camera')}</span><b>Add photo</b><small>Tap, drop or paste</small></button>`;
}
const redrawPhoto = () => { const b = $('#pPhotoBox'); if (b) b.innerHTML = photoEditor(); };

async function setFormPhoto(file){
  const mo = state.modal; if (!mo || mo.type!=='product' || !api.photosOn()) return;
  const errEl = $('#mErr'), box = $('#pPhotoBox');
  if (box) box.classList.add('busy');
  try {
    const blob = await shrinkPhoto(file);
    if (state.modal!==mo) return;   // the form was closed meanwhile
    if (mo.photo && mo.photo.url && mo.photo.blob) URL.revokeObjectURL(mo.photo.url);
    mo.photo = {blob, url:URL.createObjectURL(blob)};
    if (errEl) errEl.textContent = '';
  } catch (err) { if (errEl) errEl.textContent = friendly(err); }
  finally { if (box) box.classList.remove('busy'); }
  redrawPhoto();
}
function removeFormPhoto(){
  const mo = state.modal;
  if (mo.photo && mo.photo.blob) URL.revokeObjectURL(mo.photo.url);
  mo.photo = null; redrawPhoto();
  return false;
}
function pickPhotoFile(input){ const f = input.files[0]; input.value = ''; if (f) setFormPhoto(f); }

/* drop a picture anywhere on the product form, or paste one (Ctrl+V / ⌘V), e.g. copied from a supplier's website */
const productFormOpen = () => state.modal && state.modal.type==='product';
document.addEventListener('dragover', e => {
  if (!productFormOpen() || !e.target.closest('#productForm') || ![...(e.dataTransfer.types || [])].includes('Files')) return;
  e.preventDefault(); const b = $('#pPhotoBox'); if (b) b.classList.add('drag');
});
document.addEventListener('dragleave', e => { if (e.target.closest && e.target.closest('#productForm') && !e.relatedTarget) { const b = $('#pPhotoBox'); if (b) b.classList.remove('drag'); } });
document.addEventListener('drop', e => {
  if (!productFormOpen() || !e.target.closest('#productForm')) return;
  e.preventDefault(); const b = $('#pPhotoBox'); if (b) b.classList.remove('drag');
  const f = [...e.dataTransfer.files].find(x => /^image\//.test(x.type));
  if (f) setFormPhoto(f); else $('#mErr').textContent = 'Drop a picture file, like a JPG or PNG.';
});
document.addEventListener('paste', e => {
  if (!productFormOpen()) return;
  const item = [...(e.clipboardData ? e.clipboardData.items : [])].find(i => i.kind==='file' && /^image\//.test(i.type));
  if (!item) return;   // pasting text into a field works as usual
  e.preventDefault(); setFormPhoto(item.getAsFile());
});
