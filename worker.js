const encoder = new TextEncoder();
const SESSION_SECONDS = 60 * 60 * 24 * 7;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
}
function html(body, status = 200) {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' } });
}
function escapeHtml(s = '') { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function slugify(s) { return String(s).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90) || 'blog-post'; }
function uuid() { return crypto.randomUUID(); }
async function hmac(value, secret) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign','verify']);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
async function makeSession(secret) {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now()/1000) + SESSION_SECONDS })).replace(/=/g,'');
  return payload + '.' + await hmac(payload, secret);
}
async function isAdmin(request, env) {
  const secret = env.SESSION_SECRET || env.ADMIN_PASSWORD;
  if (!secret) return false;
  const cookie = request.headers.get('Cookie') || '';
  const token = cookie.split(';').map(x => x.trim()).find(x => x.startsWith('lce_admin='))?.slice('lce_admin='.length);
  if (!token) return false;
  const [payload, signature] = token.split('.');
  if (!payload || !signature || await hmac(payload, secret) !== signature) return false;
  try { return JSON.parse(atob(payload)).exp > Math.floor(Date.now()/1000); } catch { return false; }
}
function cookie(value, maxAge = SESSION_SECONDS) { return `lce_admin=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`; }
async function bodyJson(request) { try { return await request.json(); } catch { return null; } }
function adminPage() { return html(ADMIN_HTML); }

async function api(request, env, url) {
  const path = url.pathname;
  if (path === '/api/admin/login' && request.method === 'POST') {
    const data = await bodyJson(request);
    if (!env.ADMIN_PASSWORD) return json({ error: 'Admin password secret is not configured.' }, 503);
    if (!data || typeof data.password !== 'string' || data.password !== env.ADMIN_PASSWORD) return json({ error: 'ખોટો પાસવર્ડ.' }, 401);
    const token = await makeSession(env.SESSION_SECRET || env.ADMIN_PASSWORD);
    return json({ ok: true }, 200, { 'set-cookie': cookie(token) });
  }
  if (path === '/api/admin/logout' && request.method === 'POST') return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
  if (path.startsWith('/api/admin/')) {
    if (!(await isAdmin(request, env))) return json({ error: 'Please login.' }, 401);
    if (path === '/api/admin/posts' && request.method === 'GET') {
      const { results } = await env.DB.prepare('SELECT * FROM posts ORDER BY updated_at DESC').all();
      return json(results || []);
    }
    if (path === '/api/admin/posts' && request.method === 'POST') {
      const d = await bodyJson(request);
      if (!d || !d.title?.trim() || !d.body?.trim()) return json({ error: 'Heading અને article text જરૂરી છે.' }, 400);
      const id = uuid(), now = new Date().toISOString();
      const slug = slugify(d.slug || d.title);
      const status = d.status === 'published' ? 'published' : 'draft';
      const publishedAt = status === 'published' ? now : null;
      try {
        await env.DB.prepare(`INSERT INTO posts (id,slug,title,subtitle,body,image_key,image_url,status,seo_title,meta_description,created_at,updated_at,published_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(id, slug, d.title.trim(), (d.subtitle||'').trim(), d.body, d.image_key||'', d.image_url||'', status, d.seo_title||'', d.meta_description||'', now, now, publishedAt).run();
      } catch (e) { return json({ error: 'આ URL પહેલેથી વપરાય છે અથવા ડેટા સાચવી શકાયો નથી.' }, 409); }
      return json({ ok: true, id, slug });
    }
    const match = path.match(/^\/api\/admin\/posts\/([a-f0-9-]+)$/i);
    if (match && request.method === 'PUT') {
      const d = await bodyJson(request);
      if (!d || !d.title?.trim() || !d.body?.trim()) return json({ error: 'Heading અને article text જરૂરી છે.' }, 400);
      const now = new Date().toISOString(), slug = slugify(d.slug || d.title), status = d.status === 'published' ? 'published' : 'draft';
      const old = await env.DB.prepare('SELECT published_at FROM posts WHERE id=?').bind(match[1]).first();
      if (!old) return json({ error: 'Post not found.' }, 404);
      try {
        await env.DB.prepare(`UPDATE posts SET slug=?,title=?,subtitle=?,body=?,image_key=?,image_url=?,status=?,seo_title=?,meta_description=?,updated_at=?,published_at=? WHERE id=?`)
          .bind(slug,d.title.trim(),(d.subtitle||'').trim(),d.body,d.image_key||'',d.image_url||'',status,d.seo_title||'',d.meta_description||'',now,status==='published'?(old.published_at||now):null,match[1]).run();
      } catch { return json({ error: 'આ URL પહેલેથી વપરાય છે.' }, 409); }
      return json({ ok: true, slug });
    }
    if (match && request.method === 'DELETE') {
      const old = await env.DB.prepare('SELECT image_key FROM posts WHERE id=?').bind(match[1]).first();
      if (old?.image_key) await env.IMAGES.delete(old.image_key).catch(()=>{});
      await env.DB.prepare('DELETE FROM posts WHERE id=?').bind(match[1]).run();
      return json({ ok: true });
    }
    return json({ error: 'Not found.' }, 404);
  }
  if (path === '/api/admin/upload' && request.method === 'POST') {
    if (!(await isAdmin(request, env))) return json({ error: 'Please login.' }, 401);
    const form = await request.formData();
    const file = form.get('image');
    if (!(file instanceof File)) return json({ error: 'Image file missing.' }, 400);
    if (!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type)) return json({ error: 'JPG, PNG, WEBP અથવા GIF જ અપલોડ કરો.' }, 400);
    if (file.size > 4 * 1024 * 1024) return json({ error: 'Image 4 MB કરતાં નાની હોવી જોઈએ.' }, 400);
    const key = `${Date.now()}-${uuid()}.${file.type.split('/')[1].replace('jpeg','jpg')}`;
    await env.IMAGES.put(key, file.stream(), { httpMetadata: { contentType: file.type, cacheControl: 'public, max-age=31536000, immutable' } });
    return json({ ok: true, key, url: `/media/${key}` });
  }
  return json({ error: 'Not found.' }, 404);
}

async function publicPost(env, slug) {
  return env.DB.prepare("SELECT * FROM posts WHERE slug=? AND status='published'").bind(slug).first();
}
async function blogIndex(env, origin) {
  const { results=[] } = await env.DB.prepare("SELECT slug,title,subtitle,image_url,image_key,meta_description,published_at FROM posts WHERE status='published' ORDER BY published_at DESC").all();
  const cards = results.map(p => `<article class="card">${p.image_url ? `<img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.title)}">` : ''}<div class="inside"><p class="date">${new Date(p.published_at||Date.now()).toLocaleDateString('en-US',{year:'numeric',month:'short',day:'numeric'})}</p><h2><a href="/blog/${encodeURIComponent(p.slug)}">${escapeHtml(p.title)}</a></h2><p>${escapeHtml(p.subtitle||p.meta_description||'')}</p><a class="read" href="/blog/${encodeURIComponent(p.slug)}">Read article →</a></div></article>`).join('');
  return html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Landscape Blogs & Guides | Landscape Cost Estimator</title><meta name="description" content="Practical landscaping guides, material tips and project planning articles."><link rel="canonical" href="${origin}/blogs"><style>${BLOG_CSS}</style></head><body><header><a href="/">🌿 Landscape Cost Estimator</a><nav><a href="/">Calculator</a><a href="/blogs">Blogs</a></nav></header><main><p class="eyebrow">LANDSCAPING KNOWLEDGE</p><h1>Latest Landscape Blogs</h1><p class="lead">Helpful ideas and practical guides for planning your landscape project.</p><section class="grid">${cards || '<p>New articles coming soon.</p>'}</section></main><footer><a href="/">Home</a> · <a href="/privacy.html">Privacy</a> · <a href="/contact.html">Contact</a></footer></body></html>`);
}
async function blogPost(env, slug, origin) {
  const p = await publicPost(env, slug);
  if (!p) return html('<h1>Article not found</h1><p><a href="/blogs">Back to Blogs</a></p>',404);
  const title = escapeHtml(p.seo_title || p.title), desc = escapeHtml(p.meta_description || p.subtitle || p.title);
  const image = p.image_url ? `<img class="hero" src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.title)}">` : '';
  const paragraphs = p.body.split(/\n\s*\n/).map(x=>`<p>${escapeHtml(x).replace(/\n/g,'<br>')}</p>`).join('');
  const ld = JSON.stringify({ '@context':'https://schema.org','@type':'BlogPosting','headline':p.title,'description':p.subtitle||p.meta_description,'image':p.image_url||undefined,'datePublished':p.published_at,'dateModified':p.updated_at,'mainEntityOfPage':`${origin}/blog/${p.slug}` });
  return html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | Landscape Cost Estimator</title><meta name="description" content="${desc}"><link rel="canonical" href="${origin}/blog/${encodeURIComponent(p.slug)}"><script type="application/ld+json">${ld.replace(/</g,'\\u003c')}</script><style>${BLOG_CSS}.article{max-width:820px}.article h1{font-size:clamp(2rem,5vw,3.4rem);line-height:1.15}.article .sub{font-size:1.25rem;color:#66756e}.hero{width:100%;max-height:460px;object-fit:cover;border-radius:20px;margin:24px 0}.content{font-size:1.12rem;line-height:1.9;color:#36443d}.back{color:#08764e;font-weight:700}</style></head><body><header><a href="/">🌿 Landscape Cost Estimator</a><nav><a href="/">Calculator</a><a href="/blogs">Blogs</a></nav></header><main class="article"><a class="back" href="/blogs">← All Blogs</a><p class="eyebrow">LANDSCAPE GUIDE</p><h1>${escapeHtml(p.title)}</h1>${p.subtitle?`<p class="sub">${escapeHtml(p.subtitle)}</p>`:''}${image}<div class="content">${paragraphs}</div></main><footer><a href="/">Home</a> · <a href="/blogs">Blogs</a> · <a href="/contact.html">Contact</a></footer></body></html>`);
}
const BLOG_CSS = `*{box-sizing:border-box}body{margin:0;background:#f7faf7;color:#17231d;font-family:Arial,sans-serif}header{display:flex;align-items:center;justify-content:space-between;padding:18px max(5vw,20px);background:#fff;border-bottom:1px solid #e3ebe5;position:sticky;top:0}header a{color:#176b49;text-decoration:none;font-weight:700}nav{display:flex;gap:22px}main{max-width:1100px;margin:60px auto;padding:0 22px;min-height:65vh}.eyebrow{letter-spacing:3px;color:#14845c;font-weight:700;font-size:.82rem}h1{font-size:clamp(2.2rem,5vw,3.6rem);margin:12px 0}.lead{font-size:1.15rem;color:#65736b}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:22px;margin-top:36px}.card{background:#fff;border:1px solid #e4ebe6;border-radius:18px;overflow:hidden;box-shadow:0 8px 28px #183c2510}.card img{width:100%;height:190px;object-fit:cover}.inside{padding:22px}.date{font-size:.8rem;color:#728077}.card h2{font-size:1.35rem;line-height:1.35}.card h2 a{color:#17231d;text-decoration:none}.read{color:#08764e;font-weight:700;text-decoration:none}footer{text-align:center;padding:28px;color:#68766d;border-top:1px solid #e3ebe5}footer a{color:#176b49;text-decoration:none}`;

const ADMIN_HTML = `<!doctype html><html lang="gu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Blog Admin | Landscape Cost Estimator</title><style>*{box-sizing:border-box}body{margin:0;background:#f4f8f5;color:#17231d;font-family:Arial,sans-serif}.wrap{max-width:900px;margin:30px auto;padding:0 16px}.panel{background:#fff;border:1px solid #e1e9e3;border-radius:18px;padding:22px;margin:16px 0;box-shadow:0 8px 24px #173b2410}h1{font-size:1.8rem}label{display:block;font-weight:700;margin:15px 0 7px}input,textarea,select{width:100%;padding:13px;border:1px solid #d4dfd7;border-radius:10px;font:inherit}textarea{min-height:230px;line-height:1.6}button{border:0;border-radius:10px;padding:13px 18px;background:#087b54;color:white;font-weight:700;font-size:1rem;cursor:pointer;margin:8px 8px 0 0}.secondary{background:#e9f2ec;color:#176b49}.danger{background:#a52d2d}.muted{color:#68766d}.hidden{display:none}.row{display:flex;gap:10px;flex-wrap:wrap}.row>*{flex:1}.post{padding:14px 0;border-bottom:1px solid #e5ece7}.post strong{display:block}.status{font-size:.82rem;color:#087b54}.notice{padding:12px;background:#eef7f0;border-radius:10px;margin:12px 0}img.preview{max-width:100%;max-height:220px;border-radius:12px;margin-top:10px}a{color:#087b54}@media(max-width:600px){.panel{padding:16px}.row{display:block}}</style></head><body><div class="wrap"><h1>🌿 Blog Admin Panel</h1><p class="muted">તમારી વેબસાઇટના લેખ જાતે લખો અને પ્રકાશિત કરો.</p><section id="login" class="panel"><h2>Admin Login</h2><label>Admin Password</label><input id="password" type="password" autocomplete="current-password" placeholder="તમારો admin password"><button onclick="login()">Login</button><p id="loginMsg" class="muted"></p></section><section id="app" class="hidden"><div class="panel"><div class="row"><h2>New / Edit Blog</h2><button class="secondary" onclick="newPost()">+ New Post</button></div><input id="postId" type="hidden"><label>Blog Image (JPG, PNG, WEBP, GIF – max 4 MB)</label><input id="image" type="file" accept="image/jpeg,image/png,image/webp,image/gif"><img id="preview" class="preview hidden"><input id="imageKey" type="hidden"><input id="imageUrl" type="hidden"><label>Heading / Title *</label><input id="title" placeholder="Example: How Much Does Landscaping Cost?"><label>Subheading</label><input id="subtitle" placeholder="A short introduction to your article"><label>Article Text *</label><textarea id="body" placeholder="Write your complete blog article here. Separate paragraphs with a blank line."></textarea><div class="row"><div><label>SEO Title</label><input id="seoTitle" maxlength="65" placeholder="SEO title"></div><div><label>SEO Description</label><input id="meta" maxlength="160" placeholder="Short search description"></div></div><label>URL Slug (optional)</label><input id="slug" placeholder="auto-generated-from-heading"><div class="row"><button onclick="save('draft')" class="secondary">Save Draft</button><button onclick="save('published')">Publish Blog</button></div><p id="msg" class="muted"></p></div><div class="panel"><div class="row"><h2>Your Articles</h2><button class="secondary" onclick="loadPosts()">Refresh</button></div><div id="posts"></div><button class="secondary" onclick="logout()">Logout</button><p><a href="/blogs" target="_blank">View Blogs on Website →</a></p></div></section></div><script>
const $=id=>document.getElementById(id);let posts=[];
async function call(url,opts={}){const r=await fetch(url,{credentials:'same-origin',...opts});let d={};try{d=await r.json()}catch{}if(!r.ok)throw Error(d.error||'Request failed');return d}
async function login(){try{await call('/api/admin/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:$('password').value})});$('login').classList.add('hidden');$('app').classList.remove('hidden');await loadPosts()}catch(e){$('loginMsg').textContent=e.message}}
async function logout(){await call('/api/admin/logout',{method:'POST'});location.reload()}
function newPost(){['postId','title','subtitle','body','seoTitle','meta','slug','imageKey','imageUrl'].forEach(x=>$(x).value='');$('image').value='';$('preview').classList.add('hidden');$('msg').textContent='New article';}
$('image').addEventListener('change',async()=>{const f=$('image').files[0];if(!f)return;if(f.size>4*1024*1024){$('msg').textContent='Image 4 MB કરતાં નાની હોવી જોઈએ.';return}const fd=new FormData();fd.append('image',f);$('msg').textContent='Uploading image...';try{const d=await call('/api/admin/upload',{method:'POST',body:fd});$('imageKey').value=d.key;$('imageUrl').value=d.url;$('preview').src=d.url;$('preview').classList.remove('hidden');$('msg').textContent='Image uploaded.'}catch(e){$('msg').textContent=e.message}});
async function save(status){const d={title:$('title').value,subtitle:$('subtitle').value,body:$('body').value,seo_title:$('seoTitle').value,meta_description:$('meta').value,slug:$('slug').value,image_key:$('imageKey').value,image_url:$('imageUrl').value,status};if(!d.title.trim()||!d.body.trim()){$('msg').textContent='Heading અને Article Text જરૂરી છે.';return}try{const id=$('postId').value;if(id)await call('/api/admin/posts/'+id,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(d)});else await call('/api/admin/posts',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(d)});$('msg').textContent=status==='published'?'Blog published successfully.':'Draft saved.';newPost();await loadPosts()}catch(e){$('msg').textContent=e.message}}
async function loadPosts(){try{posts=await call('/api/admin/posts');$('posts').innerHTML=posts.map(p=>'<div class="post"><strong>'+esc(p.title)+'</strong><span class="status">'+p.status.toUpperCase()+'</span><div class="row"><button class="secondary" onclick="editPost(\''+p.id+'\')">Edit</button><button class="danger" onclick="deletePost(\''+p.id+'\')">Delete</button>'+(p.status==='published'?'<a href="/blog/'+encodeURIComponent(p.slug)+'" target="_blank">View</a>':'')+'</div></div>').join('')||'<p>No articles yet.</p>'}catch(e){$('posts').textContent=e.message;if(e.message==='Please login.'){$('login').classList.remove('hidden');$('app').classList.add('hidden')}}}
function esc(s){return String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function editPost(id){const p=posts.find(x=>x.id===id);if(!p)return;$('postId').value=p.id;$('title').value=p.title;$('subtitle').value=p.subtitle;$('body').value=p.body;$('seoTitle').value=p.seo_title;$('meta').value=p.meta_description;$('slug').value=p.slug;$('imageKey').value=p.image_key;$('imageUrl').value=p.image_url;if(p.image_url){$('preview').src=p.image_url;$('preview').classList.remove('hidden')}else $('preview').classList.add('hidden');$('msg').textContent='Editing: '+p.title;window.scrollTo({top:0,behavior:'smooth'})}
async function deletePost(id){if(!confirm('આ લેખ Delete કરવો છે?'))return;try{await call('/api/admin/posts/'+id,{method:'DELETE'});await loadPosts()}catch(e){alert(e.message)}}
(async()=>{try{await loadPosts();$('login').classList.add('hidden');$('app').classList.remove('hidden')}catch{}})();
</script></body></html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(request, env, url);
      if (url.pathname === '/admin' || url.pathname === '/admin/') return adminPage();
      if (url.pathname === '/blogs' || url.pathname === '/blogs/') return await blogIndex(env, url.origin);
      if (url.pathname.startsWith('/blog/')) return await blogPost(env, decodeURIComponent(url.pathname.slice(6)), url.origin);
      if (url.pathname.startsWith('/media/')) {
        const key = decodeURIComponent(url.pathname.slice(7));
        const obj = await env.IMAGES.get(key);
        if (!obj) return new Response('Not found', {status:404});
        return new Response(obj.body, {headers:{'content-type':obj.httpMetadata?.contentType||'application/octet-stream','cache-control':'public, max-age=31536000, immutable','x-content-type-options':'nosniff'}});
      }
      if (url.pathname === '/sitemap.xml') {
        const {results=[]}=await env.DB.prepare("SELECT slug,published_at,updated_at FROM posts WHERE status='published'").all();
        const urls=results.map(p=>`<url><loc>${url.origin}/blog/${encodeURIComponent(p.slug)}</loc><lastmod>${(p.updated_at||p.published_at||'').slice(0,10)}</lastmod></url>`).join('');
        return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${url.origin}/</loc></url><url><loc>${url.origin}/blogs</loc></url>${urls}</urlset>`,{headers:{'content-type':'application/xml; charset=utf-8'}});
      }
      return env.ASSETS.fetch(request);
    } catch (e) {
      return json({error:'Server error. Please check Cloudflare D1 and R2 bindings.'},500);
    }
  }
};
