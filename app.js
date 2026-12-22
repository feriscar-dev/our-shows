/* Our Shows — everything is stored on this device only (localStorage). No accounts, no server. */

// Refuse to run inside someone else's page (clickjacking guard; GitHub Pages can't send frame headers).
if (window.top !== window.self) { document.documentElement.innerHTML = ""; throw new Error("framed"); }

const STATUSES = [
  {id:"watching", label:"Watching"},
  {id:"next", label:"Up next"},
  {id:"paused", label:"On hold"},
  {id:"done", label:"Finished"},
  {id:"dropped", label:"Dropped"}
];
const STATUS_IDS = new Set(STATUSES.map(s=>s.id));
const ACTIVE = new Set(["watching","paused","next"]);
// Streaming services you can pick as "where we watch it" (overrides the TVmaze network).
const SERVICES = [["netflix","Netflix"],["prime","Prime Video"],["max","Max"],["hulu","Hulu"],["disney","Disney+"],["peacock","Peacock"],
  ["paramount","Paramount+"],["appletv","Apple TV+"],["amcplus","AMC+"],["starz","Starz"],["mgmplus","MGM+"],["britbox","BritBox"],["acorn","Acorn TV"],["crunchyroll","Crunchyroll"]];
const SERVICE_IDS = new Set(SERVICES.map(x=>x[0]));
const svcName = id => (SERVICES.find(x=>x[0]===id)||[,""])[1];
// Where a TV network's shows usually stream in the US. A starting guess — override per show on its page.
const NETWORK_MAP = {};
for(const [id, nets] of Object.entries({
  netflix:["netflix"], prime:["prime video","amazon","amazon prime video","amazon freevee","freevee"],
  max:["hbo","hbo max","max","cinemax","tlc","discovery","discovery channel","hgtv","food network","cnn","tbs","tnt","trutv","adult swim","cartoon network","animal planet","investigation discovery","id"],
  hulu:["hulu","fx","fxx","fx on hulu","abc","fox","freeform"],
  disney:["disney+","disney channel","disney xd","disney junior","national geographic"],
  peacock:["peacock","nbc","usa network","bravo","syfy","e!","oxygen"],
  paramount:["paramount+","paramount+ with showtime","cbs","cbs all access","showtime","comedy central","mtv","nickelodeon","bet","bet+","paramount network","vh1","cmt","tv land","smithsonian channel"],
  appletv:["apple tv+","apple tv"], amcplus:["amc","amc+","ifc","sundancetv","sundance tv","bbc america","shudder"],
  starz:["starz"], mgmplus:["mgm+","epix"], britbox:["britbox","bbc one","bbc two","bbc three","itv","itv1","itvx"],
  acorn:["acorn tv"], crunchyroll:["crunchyroll"]
})) for(const n of nets) NETWORK_MAP[n]=id;
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const TVM = "https://api.tvmaze.com";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
// DOMParser builds an inert document: scripts and onerror handlers in third-party HTML never run.
const stripTags = h => new DOMParser().parseFromString(String(h||""), "text/html").body.textContent || "";
const ls = {
  get(k,def){ try{ const v=localStorage.getItem(k); return v==null?def:JSON.parse(v); }catch(e){ return def; } },
  set(k,v){ try{ localStorage.setItem(k, JSON.stringify(v)); return true; }catch(e){ return false; } },
  del(k){ try{ localStorage.removeItem(k); }catch(e){} }
};

/* ================= validation =================
   Anything that comes from outside (TVmaze, an imported file, old saved data) passes through
   these before it's stored, so a tampered file can't smuggle in markup, odd keys or huge blobs. */
const ID_RE = /^tvm\d{1,9}$/;
const EPKEY_RE = /^s\d{1,3}e\d{1,4}$/;
const str = (v, max) => typeof v === "string" ? v.slice(0, max) : "";
const int = (v, lo, hi, def=0) => Number.isInteger(v) && v>=lo && v<=hi ? v : def;
const safeImg = u => typeof u === "string" && /^https:\/\/static\.tvmaze\.com\/[A-Za-z0-9_\/.\-]{1,300}$/.test(u) ? u : "";
const safeDate = d => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : "";
function cleanShow(raw){
  if(!raw || typeof raw !== "object" || !ID_RE.test(raw.id)) return null;
  const watched = {};
  if(raw.watched && typeof raw.watched === "object"){
    let n=0;
    for(const [k,v] of Object.entries(raw.watched)){ if(EPKEY_RE.test(k) && typeof v==="boolean"){ watched[k]=v; if(++n>20000) break; } }
  }
  return {
    id: raw.id,
    tvmazeId: int(raw.tvmazeId, 1, 999999999, +raw.id.slice(3)),
    imdb: /^tt\d{1,10}$/.test(raw.imdb||"") ? raw.imdb : "",
    title: str(raw.title, 200) || "Untitled",
    image: safeImg(raw.image),
    service: str(raw.service, 60),
    watchOn: SERVICE_IDS.has(raw.watchOn) ? raw.watchOn : "",
    year: /^\d{4}$/.test(raw.year||"") ? raw.year : "",
    status: STATUS_IDS.has(raw.status) ? raw.status : "watching",
    who: ["both","a","b"].includes(raw.who) ? raw.who : "both",
    rating: int(raw.rating, 0, 5),
    notes: str(raw.notes, 1000),
    watched,
    createdAt: int(raw.createdAt, 0, 1e14, Date.now()),
    updatedAt: int(raw.updatedAt, 0, 1e14, Date.now())
  };
}
const cleanNames = n => ({ a: str(n&&n.a,30) || "Person 1", b: str(n&&n.b,30) || "Person 2" });

/* ================= dates ================= */
function addMonths(ds, n){
  const d=parseD(ds), t=new Date(d.getFullYear(), d.getMonth()+n, 1);
  t.setDate(Math.min(d.getDate(), new Date(t.getFullYear(), t.getMonth()+1, 0).getDate()));
  return todayStr(t);
}
// Next monthly renewal on or after today for a subscription that started on `since`.
function nextRenewal(since){ const t=todayStr(); let n=1, r=addMonths(since,1); while(r<t && n<1200){ n++; r=addMonths(since,n); } return r; }
const monthAfter = ds => { const d=parseD(ds); return new Date(d.getFullYear(), d.getMonth()+1, 1).toLocaleDateString(undefined,{month:"long"}); };
const hrs = min => min<=0 ? "0h" : min<60 ? `${Math.max(1,Math.round(min))}m` : `~${Math.round(min/60)}h`;
function todayStr(d=new Date()){ return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); }
function parseD(s){ const [y,m,d]=s.split("-").map(Number); return new Date(y,m-1,d); }
function daysFrom(s){ return Math.round((parseD(s)-parseD(todayStr()))/86400000); }
function fmtD(s){ return parseD(s).toLocaleDateString(undefined,{weekday:"short",month:"short",day:"numeric"}); }
function relD(s){
  const n=daysFrom(s);
  if(n===0) return "today"; if(n===-1) return "yesterday"; if(n===1) return "tomorrow";
  if(n<0&&n>-7) return `${-n} days ago`; if(n>0&&n<7) return `in ${n} days`;
  return fmtD(s);
}

/* ================= TVmaze ================= */
// TVmaze allows ~20 requests per 10 seconds; stay under that and back off on 429.
const EP_TTL = 6*3600*1000;
const epCache = {};            // tvmazeId -> {at, eps:[{s,e,t,d}], status, summary}
const epLoading = new Set();
const fetchQ = []; let active = 0; const starts = [];
function tvmFetch(path){
  return new Promise((resolve,reject)=>{ fetchQ.push({path,resolve,reject}); pump(); });
}
function pump(){
  while(active<3 && fetchQ.length){
    const now=Date.now(); while(starts.length && now-starts[0]>10000) starts.shift();
    if(starts.length>=18){ setTimeout(pump, 10000-(now-starts[0])+50); return; }
    starts.push(now);
    const job = fetchQ.shift(); active++;
    const go = (tries) => fetch(TVM+job.path, {credentials:"omit", referrerPolicy:"no-referrer"}).then(r=>{
      if(r.status===429 && tries<4) return new Promise(res=>setTimeout(res,2500*(tries+1))).then(()=>go(tries+1));
      if(!r.ok){ const e=new Error("HTTP "+r.status); e.status=r.status; throw e; }
      return r.json();
    });
    go(0).then(job.resolve, job.reject).finally(()=>{ active--; pump(); });
  }
}
function cacheGet(tid){
  if(!epCache[tid]) epCache[tid] = ls.get("ep:"+tid, null);
  return epCache[tid];
}
function cacheShowData(tid, data){
  const eps = ((data._embedded&&data._embedded.episodes)||[])
    .filter(x=>Number.isInteger(x.season) && Number.isInteger(x.number) && x.season>=1 && x.number>=1)
    .map(x=>({s:x.season,e:x.number,t:str(x.name,200),d:safeDate(x.airdate),r:int(x.runtime,1,600)}));
  const c = {at:Date.now(), eps, status:str(data.status,20), summary:stripTags(data.summary).slice(0,600),
    rt:int(data.averageRuntime,1,600)||int(data.runtime,1,600)};
  epCache[tid]=c; ls.set("ep:"+tid, c);
  return c;
}
function needsFetch(tid){ const c=cacheGet(tid); return !c || Date.now()-c.at > EP_TTL; }
async function loadEpisodes(tid, force){
  if(!tid || epLoading.has(tid)) return;
  if(!force && !needsFetch(tid)) return;
  epLoading.add(tid); rerender();
  try{ cacheShowData(tid, await tvmFetch(`/shows/${tid}?embed=episodes`)); }
  catch(err){ if(force) toast("Couldn't reach TVmaze — check your connection"); }
  finally{ epLoading.delete(tid); rerender(); }
}
function refreshActive(){
  for(const s of Store.list()) if(ACTIVE.has(s.status)) loadEpisodes(s.tvmazeId,false);
}
const serviceOf = sh => str((sh.webChannel&&sh.webChannel.name) || (sh.network&&sh.network.name), 60);
function showFromTvmaze(sh, extra){
  return cleanShow({
    id: "tvm"+sh.id, tvmazeId: sh.id, imdb: sh.externals && sh.externals.imdb,
    title: sh.name, image: sh.image && sh.image.medium, service: serviceOf(sh),
    year: (sh.premiered||"").slice(0,4), status:"watching", who:"both", rating:0, notes:"",
    watched:{}, createdAt:Date.now(), ...extra
  });
}

/* ================= storage (this device only) ================= */
const Store = (() => {
  const LKEY = "ourshows.local";
  let shows = new Map();
  let names = {a:"Person 1", b:"Person 2"};

  function load(){
    const j = ls.get(LKEY,{}) || {};
    shows = new Map();
    for(const raw of Object.values(j.shows||{})){ const s=cleanShow(raw); if(s) shows.set(s.id,s); }
    if(j.names) names = cleanNames(j.names);
  }
  function save(){
    if(!ls.set(LKEY,{shows:Object.fromEntries(shows),names})) toast("Couldn't save — phone storage may be full");
    rerender();
  }
  load();

  function write(id, patch, isNew){
    const cur = shows.get(id);
    if(!isNew && !cur) return;
    const merged = isNew ? {id,...patch} : {...cur, ...patch, watched: patch.watched ? {...cur.watched, ...patch.watched} : cur.watched};
    const s = cleanShow({...merged, updatedAt:Date.now()});
    if(s){ shows.set(id, s); save(); }
  }
  // Add or update many shows at once (imports). Existing watched marks are kept; incoming ones are added on top.
  function mergeMany(list){
    let added=0, updated=0;
    for(const raw of list){
      const inc = cleanShow(raw); if(!inc) continue;
      const cur = shows.get(inc.id);
      if(cur){ shows.set(inc.id, {...cur, ...inc, watched:{...cur.watched, ...inc.watched}, createdAt:cur.createdAt}); updated++; }
      else { shows.set(inc.id, inc); added++; }
    }
    save();
    return {added, updated};
  }
  function remove(id){ shows.delete(id); save(); }
  function setNames(n){ names = cleanNames(n); save(); }
  return {
    write, mergeMany, remove, setNames,
    get names(){ return names; },
    get(id){ return shows.get(id); },
    list(){ return [...shows.values()]; }
  };
})();

/* ================= status line + backups ================= */
const BKEY = "ourshows.lastBackup";
function backupAgeText(){
  const t = ls.get(BKEY, 0);
  if(!t) return {txt:"No backup saved yet", warn:Store.list().length>0};
  const d = Math.floor((Date.now()-t)/86400000);
  return {txt:`Last backup ${d===0?"today":d===1?"yesterday":d+" days ago"}`, warn:d>=14};
}
function setStatusLine(){
  const el=$("sync"), b=backupAgeText();
  const soon = Services.active().filter(x=>daysFrom(x.date)<=5)
    .map(x=>`${svcName(x.id)} ${x.mode==="sub"?"renews":"ends"} ${relD(x.date)}`);
  el.innerHTML = `Saved on this phone only · ${esc(b.txt)} · <button id="backupLink">${b.warn?"Back up now":"Backup"}</button>`
    + (soon.length ? `<br><button id="renewLink">⚠ ${esc(soon.join(" · "))}</button>` : "");
  el.classList.toggle("warn", b.warn || soon.length>0);
  $("backupLink").onclick = openSettings;
  if($("renewLink")) $("renewLink").onclick = ()=>{ tab="planner"; render(); };
}

/* ================= my streaming services (this device only) ================= */
// mode: rotate (subscribe some months) · sub (rotating, subscribed now, since a date) · always (keep year-round) · none (don't use)
// mode: rotate (subscribe some months) · sub (have it now; renews monthly from `since`) ·
//       cancelled (have it until `until`, won't renew) · always (kept year-round) · none (don't use)
const SVC_MODES = [["rotate","Rotate"],["sub","Subscribed now"],["cancelled","Cancelled · ends on…"],["always","Always on"],["none","Don't use"]];
const Services = (() => {
  const K="ourshows.services";
  let conf = clean(ls.get(K, {}));
  function clean(raw){
    const out={}, t=todayStr();
    if(raw && typeof raw==="object") for(const [id,v] of Object.entries(raw)){
      if(!SERVICE_IDS.has(id) || !v || !SVC_MODES.some(m=>m[0]===v.mode)) continue;
      const c = {mode:v.mode, since:"", until:""};
      if(v.mode==="sub") c.since = safeDate(v.since) || t;
      if(v.mode==="cancelled"){
        c.until = safeDate(v.until) || addMonths(t,1);
        if(c.until < t){ c.mode="rotate"; c.until=""; }   // access has ended: back to the rotation pool
      }
      out[id]=c;
    }
    return out;
  }
  const save = () => ls.set(K, conf);
  return {
    get(id){ const c=conf[id]; return c && !(c.mode==="cancelled" && c.until<todayStr()) ? c : {mode:"rotate", since:"", until:""}; },
    set(id, v){ conf = clean({...conf, [id]:v}); save(); render(); },
    all(){ return {...conf}; },
    replace(raw){ conf = clean(raw); save(); render(); },
    // Services you can watch right now (subscribed or cancelled-but-not-yet-ended), with the date that matters.
    active(){ return Object.keys(conf).map(id=>({id, c:this.get(id)})).filter(x=>x.c.mode==="sub"||x.c.mode==="cancelled")
      .map(x=>({id:x.id, mode:x.c.mode, date: x.c.mode==="sub" ? nextRenewal(x.c.since) : x.c.until})); }
  };
})();
function renderSvcSettings(){
  const t=todayStr();
  $("svcList").innerHTML = SERVICES.map(([id,name])=>{
    const c=Services.get(id);
    const extra = c.mode==="sub"
      ? `<label class="since">since <input type="date" data-since="${id}" value="${c.since}" max="${t}"> · renews <b>${esc(fmtD(nextRenewal(c.since)))}</b></label>`
      : c.mode==="cancelled"
      ? `<label class="since">access ends <input type="date" data-until="${id}" value="${c.until}" min="${t}"> · ${daysFrom(c.until)===0?"today":daysFrom(c.until)+" days left"}</label>` : "";
    return `<div class="svcrow"><span class="n">${esc(name)}</span>
      <select data-mode="${id}" aria-label="${esc(name)}">${SVC_MODES.map(([m,l])=>`<option value="${m}" ${c.mode===m?"selected":""}>${l}</option>`).join("")}</select>${extra}</div>`;
  }).join("");
}

async function exportBackup(){
  const data = {app:"our-shows", version:1, exportedAt:new Date().toISOString(), names:Store.names, services:Services.all(), shows:Store.list()};
  const name = `our-shows-backup-${todayStr()}.json`;
  const blob = new Blob([JSON.stringify(data)], {type:"application/json"});
  const file = new File([blob], name, {type:"application/json"});
  if(navigator.canShare && navigator.canShare({files:[file]})){
    try{ await navigator.share({files:[file], title:"Our Shows backup"}); markBackedUp(); return; }
    catch(e){ if(e.name==="AbortError") return; }
  }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href), 10000);
  markBackedUp();
}
function markBackedUp(){ ls.set(BKEY, Date.now()); setStatusLine(); paintBackupAge(); toast("Backup saved"); }
function paintBackupAge(){ $("backupAge").textContent = backupAgeText().txt + "."; }

function importMsg(html){ const el=$("importMsg"); el.style.display = html ? "" : "none"; el.innerHTML = html; }
let importing = false;
async function importFile(file){
  if(importing) return;
  if(file.size > 25*1024*1024){ importMsg("That file is too large to be a backup (over 25 MB)."); return; }
  let data;
  try{ data = JSON.parse(await file.text()); }catch(e){ importMsg("That file isn't valid JSON, so nothing was imported."); return; }
  if(data && data.app==="our-shows" && data.shows && typeof data.shows==="object") return importBackup(data);
  if(Array.isArray(data) && data.length && data.every(x=>x && typeof x==="object" && Array.isArray(x.seasons))) return importSeriesGuide(data);
  importMsg("Didn't recognise that file. It should be an Our Shows backup or a SeriesGuide shows export.");
}
function importBackup(data){
  const list = Object.values(data.shows).slice(0, 5000);
  if(!confirm(`Import ${list.length} show${list.length===1?"":"s"} from this backup? Shows already on this phone get the backup's details, and watched episodes from both are kept.`)) return;
  const {added, updated} = Store.mergeMany(list);
  if(data.names) Store.setNames(data.names);
  if(data.services) Services.replace(data.services);
  importMsg(`Restored backup: ${added} added, ${updated} updated.`);
  refreshActive();
}
async function importSeriesGuide(arr){
  const items = arr.slice(0, 1000);
  if(!confirm(`Import ${items.length} shows from SeriesGuide? Each one is matched on TVmaze and its watched episodes are ticked. This takes about a minute.`)) return;
  importing = true; $("importBtn").disabled = true;
  const missed = [], ready = []; let done = 0;
  const progress = () => importMsg(`<span class="spin"></span>Importing… ${done} of ${items.length}`);
  progress();
  await Promise.all(items.map(async x=>{
    const title = str(x.title, 200) || "(untitled)";
    try{
      const imdb = /^tt\d{1,10}$/.test(x.imdb_id||"") ? x.imdb_id : "";
      const tvdb = int(x.tvdb_id, 1, 999999999);
      let sh = null;
      if(imdb) sh = await tvmFetch(`/lookup/shows?imdb=${imdb}`).catch(()=>null);
      if(!sh && tvdb) sh = await tvmFetch(`/lookup/shows?thetvdb=${tvdb}`).catch(()=>null);
      if(!sh || !Number.isInteger(sh.id)){ missed.push(title); return; }
      const full = await tvmFetch(`/shows/${sh.id}?embed=episodes`);
      const cache = cacheShowData(sh.id, full);
      const watched = {};
      for(const se of x.seasons){
        if(!se || !Number.isInteger(se.season) || se.season<1 || !Array.isArray(se.episodes)) continue;
        for(const ep of se.episodes) if(ep && ep.watched===true && Number.isInteger(ep.episode) && ep.episode>=1) watched[`s${se.season}e${ep.episode}`]=true;
      }
      const airedEps = cache.eps.filter(aired);
      const allSeen = airedEps.length && airedEps.every(ep=>watched[key(ep)]);
      const status = x.hidden===true ? "dropped" : (cache.status==="Ended" && allSeen) ? "done" : "watching";
      const r = int(x.rating_user, 0, 10);
      ready.push(showFromTvmaze(full, {status, watched, rating: r ? Math.min(5, Math.max(1, Math.round(r/2))) : 0}));
    }catch(e){ missed.push(title); }
    finally{ done++; progress(); }
  }));
  const {added, updated} = Store.mergeMany(ready);
  importing = false; $("importBtn").disabled = false;
  importMsg(`Imported from SeriesGuide: ${added} added, ${updated} updated.` +
    (missed.length ? `<br>Couldn't find on TVmaze (add these by hand): <b>${missed.map(esc).join(", ")}</b>` : ""));
  render();
}

/* ================= episode helpers ================= */
const key = ep => `s${ep.s}e${ep.e}`;
const epsOf = s => (s.tvmazeId && cacheGet(s.tvmazeId)?.eps) || [];
const isW = (s,ep) => !!(s.watched && s.watched[key(ep)]);
const aired = ep => !!ep.d && ep.d <= todayStr();
const code = ep => `S${ep.s} E${ep.e}`;
function stats(s){
  const eps = epsOf(s), air = eps.filter(aired);
  const unw = air.filter(ep=>!isW(s,ep));
  const fresh = unw.filter(ep=>daysFrom(ep.d) >= -7);
  const upcoming = eps.filter(ep=>ep.d && !aired(ep));
  return {eps, air, unw, fresh, upcoming, watched: air.length-unw.length, next: unw[0]};
}

/* ================= UI state ================= */
let tab = "new", whoFilter = "all", openId = null, progFilter = "all";
let svcFilter = typeof ls.get("ourshows.svcFilter","all")==="string" ? ls.get("ourshows.svcFilter","all") : "all";
const openSeasons = new Set();
const whoLabel = w => w==="a"?Store.names.a : w==="b"?Store.names.b : "Together";
const whoOk = s => whoFilter==="all" || (s.who||"both")===whoFilter;
// The service shown on a show: your override if you set one, otherwise TVmaze's network.
const autoSvc = s => NETWORK_MAP[(s.service||"").toLowerCase()] || "";
const effSvc = s => s.watchOn || autoSvc(s);              // service id, or "" if the network isn't a known platform
const svcLabel = s => svcName(effSvc(s)) || s.service || "";
const svcOk = s => svcFilter==="all" || svcLabel(s)===svcFilter;
const vis = s => whoOk(s) && svcOk(s);
const posterHTML = (s, cls="") => safeImg(s.image) ? `<div class="poster ${cls}" style="background-image:url('${safeImg(s.image)}')"></div>` : `<div class="poster ${cls}">${esc((s.title||"?").slice(0,14))}</div>`;

function newFeed(){
  return Store.list().filter(s=>ACTIVE.has(s.status)&&vis(s)).map(s=>({s,st:stats(s)})).filter(x=>x.st.unw.length)
    .sort((a,b)=>{
      const la=a.st.unw.at(-1).d, lb=b.st.unw.at(-1).d;
      return (b.st.fresh.length?1:0)-(a.st.fresh.length?1:0) || lb.localeCompare(la);
    });
}
function upcomingFeed(){
  const out=[];
  Store.list().filter(s=>s.status!=="dropped"&&vis(s)).forEach(s=>stats(s).upcoming.forEach(ep=>out.push({s,ep})));
  return out.sort((a,b)=>a.ep.d.localeCompare(b.ep.d)).slice(0,60);
}

let rerenderQueued=false;
function rerender(){ if(rerenderQueued) return; rerenderQueued=true; requestAnimationFrame(()=>{ rerenderQueued=false; render(); if(openId) renderDetail(); }); }

function render(){
  const all = Store.list();
  setStatusLine();
  const nNew = newFeed().reduce((n,x)=>n+x.st.unw.length,0);
  const nUp = upcomingFeed().length;
  const tabs = [{id:"new",label:"New episodes",n:nNew,hot:true},{id:"soon",label:"Coming up",n:nUp},{id:"planner",label:"Planner"}]
    .concat(STATUSES.map(st=>({id:st.id,label:st.label,n:all.filter(s=>s.status===st.id&&vis(s)).length})));
  $("tabs").innerHTML = tabs.map(t=>`<button class="tab ${t.hot&&t.n?"hot":""} ${tab===t.id?"on":""}" data-tab="${t.id}">${t.label}${t.n?`<b>${t.n}</b>`:""}</button>`).join("");
  $("who").innerHTML = [["all","Everyone"],["both","Together"],["a",Store.names.a],["b",Store.names.b]]
    .map(([k,l])=>`<button class="${whoFilter===k?"on":""}" data-who="${k}">${esc(l)}</button>`).join("");

  renderFilters(all);
  const loadingAny = all.some(s=>epLoading.has(s.tvmazeId));
  let html="";
  if(tab==="new"){
    const feed=newFeed();
    html = feed.length ? feed.map(({s})=>showCard(s)).join("") : (loadingAny ? empty("Checking for new episodes…","") : empty("You're all caught up", all.length ? "No unwatched episodes have aired for the shows you're watching." : "Tap <i>+ Add show</i> to start your list, or import a backup from Settings."));
  } else if(tab==="planner"){
    html = plannerHTML();
  } else if(tab==="soon"){
    const feed=upcomingFeed(); let last="";
    html = feed.length ? feed.map(({s,ep})=>{
      const lab=relD(ep.d), head = lab!==last ? `<div class="daylabel">${esc(daysFrom(ep.d)<7?lab+" · "+fmtD(ep.d):fmtD(ep.d))}</div>` : ""; last=lab;
      return `${head}<div class="card"><div class="top">${posterHTML(s)}<div class="main" data-open="${esc(s.id)}"><div class="title">${esc(s.title)}</div>
        <div class="next">${code(ep)}${ep.t?` · <b>${esc(ep.t)}</b>`:""}</div>
        <div class="meta">${svcLabel(s)?`<span class="pill svc">${esc(svcLabel(s))}</span>`:""}<span class="pill">${esc(whoLabel(s.who))}</span></div></div></div></div>`;
    }).join("") : empty("Nothing scheduled","No announced air dates for your shows yet.");
  } else if(tab==="watching"){
    // Two groups: shows with episodes waiting, then shows you're caught up on (soonest next episode first).
    const list = all.filter(s=>s.status==="watching"&&vis(s)).map(s=>({s,st:stats(s)}));
    const prog = list.filter(x=>x.st.unw.length || !x.st.eps.length).sort((a,b)=>b.s.updatedAt-a.s.updatedAt);
    const caught = list.filter(x=>!x.st.unw.length && x.st.eps.length)
      .sort((a,b)=>(a.st.upcoming[0]?.d||"9999").localeCompare(b.st.upcoming[0]?.d||"9999") || a.s.title.localeCompare(b.s.title));
    const groups = [["prog","In progress",prog],["caught","Caught up",caught]].filter(([k,,l])=>l.length && (progFilter==="all"||progFilter===k));
    html = groups.length ? groups.map(([,label,l])=>`<div class="daylabel">${label} · ${l.length}</div>`+l.map(x=>showCard(x.s)).join("")).join("")
      : empty(all.length?"Empty":"Nothing here yet", all.length?"No shows match these filters.":"Tap <i>+ Add show</i> to start your list.");
  } else {
    const list = all.filter(s=>s.status===tab&&vis(s)).sort((x,y)=> tab==="next" ? x.createdAt-y.createdAt : y.updatedAt-x.updatedAt);
    html = list.length ? list.map(showCard).join("") : empty(all.length?"Empty":"Nothing here yet", all.length?`No shows in ${STATUSES.find(s=>s.id===tab).label.toLowerCase()}.`:"Tap <i>+ Add show</i> to start your list.");
  }
  $("list").innerHTML = html;
}
/* ================= rotation planner ================= */
// Groups every Watching / Up next / On hold show by where you watch it, totals what's ready to watch,
// and suggests which rotating service to subscribe to next (and when to cancel the current one).
function plannerHTML(){
  const groups = new Map();
  for(const s of Store.list().filter(s=>ACTIVE.has(s.status)&&whoOk(s))){
    const st=stats(s), c=cacheGet(s.tvmazeId), rt=(c&&c.rt)||40;
    const min = st.unw.reduce((m,ep)=>m+(ep.r||rt),0);
    let finale="";
    if(st.upcoming.length){
      const season=st.upcoming[0].s;
      finale = st.eps.filter(ep=>ep.s===season && ep.d).map(ep=>ep.d).sort().at(-1) || "";
    }
    if(!st.unw.length && !st.upcoming.length) continue;
    const k = effSvc(s) || "net:"+(s.service||"Unknown network");
    if(!groups.has(k)) groups.set(k, {k, id:effSvc(s), shows:[], min:0, eps:0});
    const g=groups.get(k); g.shows.push({s, n:st.unw.length, min, up:st.upcoming.length, finale, season:st.upcoming[0]?.s}); g.min+=min; g.eps+=st.unw.length;
  }
  for(const {id} of Services.active()) if(!groups.has(id)) groups.set(id, {k:id, id, shows:[], min:0, eps:0});
  const all=[...groups.values()];
  if(!all.length) return empty("Nothing to plan yet","Add shows (or mark them Watching / Up next / On hold) and they'll be grouped here by streaming service.");
  const mode = g => g.id ? Services.get(g.id).mode : "other";
  const subs = all.filter(g=>mode(g)==="sub"||mode(g)==="cancelled");
  const cands = all.filter(g=>mode(g)==="rotate").sort((a,b)=>b.min-a.min);
  const always = all.filter(g=>mode(g)==="always").sort((a,b)=>b.min-a.min);
  const other = all.filter(g=>mode(g)==="none"||mode(g)==="other").sort((a,b)=>b.shows.length-a.shows.length);
  // Seasons still airing within ~10 weeks are worth waiting for; later than that, don't hold the month hostage.
  const soonFinales = g => g.shows.filter(x=>x.finale && daysFrom(x.finale)>=0 && daysFrom(x.finale)<=70).sort((a,b)=>b.finale.localeCompare(a.finale));
  const showRows = g => g.shows.sort((a,b)=>b.min-a.min).map(x=>`<div class="prow" data-open="${esc(x.s.id)}"><span>${esc(x.s.title)}</span><span>${
    [x.n?`${x.n} ep${x.n===1?"":"s"} · ${hrs(x.min)}`:"", x.finale&&x.up?`S${x.season} airing until ${esc(fmtD(x.finale))}`:x.up?`${x.up} upcoming`:""].filter(Boolean).join(" · ")}</span></div>`).join("");
  const name = g => g.id ? esc(svcName(g.id)) : esc(g.k.slice(4));
  let out = `<div class="hint" style="margin:-4px 2px 4px">Counts Watching, Up next and On hold shows. Set which services you rotate in <button class="link" id="svcSetLink" style="padding:0">Settings</button>.</div>`;

  for(const g of subs){
    const a=Services.active().find(x=>x.id===g.id), r=a.date, d=daysFrom(r), fin=soonFinales(g)[0];
    let advice, pill;
    if(a.mode==="sub"){
      pill = `Subscribed · renews ${esc(relD(r))}`;
      advice = fin && fin.finale>r ? `${hrs(g.min)} ready now; ${esc(fin.s.title)} keeps airing until ${esc(fmtD(fin.finale))}. Keep another month, or cancel and come back after.`
        : fin ? `${esc(fin.s.title)} finishes ${esc(fmtD(fin.finale))} — watch it${g.eps?` and the ${hrs(g.min)} ready now`:""}, then cancel before ${fmtD(r)}.`
        : g.min > 30*60 ? `${hrs(g.min)} left — likely more than a month of watching. Keep it another month, or cancel before ${fmtD(r)} and come back later.`
        : g.eps ? `${hrs(g.min)} left — finish before ${fmtD(r)}, then cancel.`
        : `Nothing left to watch — cancel before ${fmtD(r)}.`;
    } else {
      pill = `Cancelled · ends ${esc(relD(r))}`;
      advice = fin && fin.finale>r ? `${hrs(g.min)} ready now. ${esc(fin.s.title)} keeps airing until ${esc(fmtD(fin.finale))}, after your access ends — catch the rest next time.`
        : g.min > 30*60 ? `${hrs(g.min)} left — more than you'll likely finish by ${fmtD(r)}. Watch your favorites first; the rest waits for next time.`
        : g.eps ? `${hrs(g.min)} left — finish before access ends ${fmtD(r)}.`
        : `Nothing left to watch — it ends on its own ${fmtD(r)}.`;
    }
    out += `<div class="card plan ${d<=5?"warn":""}"><div class="ph"><span>${name(g)}</span><span class="pill ok">${pill}</span></div>
      <div class="next"><b>${advice}</b></div>${showRows(g)}</div>`;
  }
  cands.forEach((g,i)=>{
    const fin=soonFinales(g)[0];
    const when = fin ? `Best month: <b>${monthAfter(fin.finale)}</b>, after ${esc(fin.s.title)} finishes ${esc(fmtD(fin.finale))}` : g.eps ? `<b>Ready now</b>` : "Nothing aired yet";
    out += `<div class="card plan ${i===0&&g.eps?"top":""}"><div class="ph"><span>${name(g)}</span>${i===0&&g.eps?`<span class="pill new">Subscribe next</span>`:""}</div>
      <div class="next">${g.eps} episode${g.eps===1?"":"s"} · ${hrs(g.min)} · ${g.shows.length} show${g.shows.length===1?"":"s"}</div>
      <div class="next">${when}</div>${showRows(g)}</div>`;
  });
  if(always.length) out += `<div class="daylabel">Always on</div><div class="card plan">${always.map(g=>`<div class="prow"><span>${name(g)}</span><span>${g.eps} eps · ${hrs(g.min)}</span></div>`).join("")}</div>`;
  if(other.length) out += `<div class="daylabel">Not on your services</div><div class="card plan"><div class="hint">Set “Where we watch it” on a show's page if it streams somewhere you have.</div>${
    other.map(g=>`<div class="prow"><span>${name(g)}</span><span>${g.shows.map(x=>esc(x.s.title)).join(", ")}</span></div>`).join("")}</div>`;
  return out;
}

function renderFilters(all){
  const parts=[];
  if(tab==="planner"){ $("filters").style.display="none"; return; }
  if(tab==="watching") parts.push(...[["all","All"],["prog","In progress"],["caught","Caught up"]]
    .map(([k,l])=>`<button type="button" data-prog="${k}" class="${progFilter===k?"on":""}">${l}</button>`), `<span class="sep"></span>`);
  const svcs=[...new Set(all.filter(whoOk).map(svcLabel).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
  if(svcFilter!=="all" && !svcs.includes(svcFilter)) svcFilter="all";
  if(svcs.length>1) parts.push(`<button type="button" data-svc="all" class="${svcFilter==="all"?"on":""}">All services</button>`,
    ...svcs.map(v=>`<button type="button" data-svc="${esc(v)}" class="${svcFilter===v?"on":""}">${esc(v)}</button>`));
  else if(parts.length) parts.pop();
  $("filters").innerHTML = parts.join("");
  $("filters").style.display = parts.length ? "" : "none";
}
$("filters").addEventListener("click", e=>{
  const p=e.target.closest("[data-prog]"), v=e.target.closest("[data-svc]");
  if(p){ progFilter=p.dataset.prog; render(); }
  if(v){ svcFilter=v.dataset.svc; ls.set("ourshows.svcFilter", svcFilter); render(); }
});
const empty = (t,m) =>`<div class="empty"><b>${t}</b>${m}</div>`;
function epRow(s, ep){
  const w=isW(s,ep), fresh = ep.d && daysFrom(ep.d)>=-7 && daysFrom(ep.d)<=0;
  const canTick = aired(ep);
  return `<div class="eprow"><div class="info"><div class="code">${code(ep)}</div>
    <div class="name">${esc(ep.t||"Episode "+ep.e)}</div>
    ${ep.d?`<div class="when ${fresh&&!w?"fresh":""}">${aired(ep)?"Aired ":"Airs "}${esc(relD(ep.d))}</div>`:`<div class="when">Date not announced</div>`}</div>
    ${canTick||w?`<button class="check ${w?"done":""}" data-tog="${esc(s.id)}" data-k="${key(ep)}" aria-label="${w?"Mark unwatched":"Mark watched"}">${CHECK}</button>`:""}</div>`;
}
function showCard(s){
  const st=stats(s), act=ACTIVE.has(s.status), loading=epLoading.has(s.tvmazeId);
  const pct = st.air.length ? Math.round(st.watched/st.air.length*100) : 0;
  let line="";
  if(!st.eps.length) line = `<div class="next">${loading?'<span class="spin"></span>Loading episodes…':"Tap to load episodes"}</div>`;
  else if(act && st.next) line = `<div class="next">Next: <b>${code(st.next)}${st.next.t?" · "+esc(st.next.t):""}</b></div>`;
  else if(act && st.upcoming[0]) line = `<div class="next">Caught up · next airs <b>${esc(relD(st.upcoming[0].d))}</b></div>`;
  else if(act) line = `<div class="next">${cacheGet(s.tvmazeId)?.status==="Ended" ? "Caught up · series ended, you've seen it all" : "Caught up · no new episodes announced yet"}</div>`;
  return `<div class="card"><div class="top">${posterHTML(s)}<div class="main" data-open="${esc(s.id)}">
      <div class="title">${esc(s.title)}</div>
      <div class="meta">
        ${act&&st.fresh.length?`<span class="pill new">${st.fresh.length} new</span>`:""}
        ${act&&st.unw.length?`<span class="pill unw">${st.unw.length} unwatched</span>`:""}
        ${svcLabel(s)?`<span class="pill svc">${esc(svcLabel(s))}</span>`:""}
        <span class="pill">${esc(whoLabel(s.who))}</span>
        ${s.rating?`<span class="pill stars">${"★".repeat(s.rating)}</span>`:""}
      </div>${line}</div>
      ${act&&st.next?`<button class="check" data-tog="${esc(s.id)}" data-k="${key(st.next)}" aria-label="Mark ${code(st.next)} watched">${CHECK}</button>`:""}
    </div>${st.air.length?`<div class="bar"><i style="width:${pct}%"></i></div>`:""}</div>`;
}

/* ================= list interactions ================= */
$("tabs").addEventListener("click", e=>{ const b=e.target.closest("[data-tab]"); if(!b) return; tab=b.dataset.tab; render(); });
$("who").addEventListener("click", e=>{ const b=e.target.closest("[data-who]"); if(!b) return; whoFilter=b.dataset.who; render(); });
function setWatched(s, list, val){
  if(!list.length) return;
  const w={}; list.forEach(ep=>w[key(ep)]=val);
  const patch={watched:w};
  if(val && (s.status==="next"||s.status==="paused")) patch.status="watching";
  Store.write(s.id, patch);
}
function toggle(id,k){
  const s=Store.get(id); if(!s) return;
  const ep=epsOf(s).find(x=>key(x)===k); if(!ep) return;
  const val=!isW(s,ep); setWatched(s,[ep],val);
  toast(`${s.title} ${code(ep)} ${val?"watched ✓":"unmarked"}`);
}
$("list").addEventListener("click", e=>{
  const t=e.target.closest("[data-tog]"), open=e.target.closest("[data-open]");
  if(e.target.closest("#svcSetLink")){ openSettings(); return; }
  if(t){ toggle(t.dataset.tog,t.dataset.k); return; }
  if(open) openDetail(open.dataset.open);
});

/* ================= sheets ================= */
function show(el){ $("scrim").classList.add("open"); el.classList.add("open"); }
function hideAll(){ $("scrim").classList.remove("open"); document.querySelectorAll(".sheet").forEach(s=>s.classList.remove("open")); openId=null; }
$("scrim").addEventListener("click", hideAll);
// ✕ / Done buttons on every sheet. On a show's page this goes through Done so unsaved notes are kept.
document.addEventListener("click", e=>{
  if(!e.target.closest("[data-close]")) return;
  if(openId && $("showSheet").classList.contains("open")) $("doneBtn").click(); else hideAll();
});
document.addEventListener("keydown", e=>{ if(e.key==="Escape") hideAll(); });

/* ---- add ---- */
let findCtl=null;
$("addBtn").addEventListener("click", ()=>{
  $("findQ").value=""; $("findResults").innerHTML=""; $("findNote").textContent="";
  show($("addSheet")); setTimeout(()=>$("findQ").focus(),250);
});
$("findForm").addEventListener("submit", async e=>{
  e.preventDefault();
  const q=$("findQ").value.trim().slice(0,100); if(!q) return;
  findCtl?.abort(); findCtl=new AbortController();
  $("findNote").innerHTML='<span class="spin"></span>Searching…'; $("findResults").innerHTML="";
  try{
    const r = await fetch(`${TVM}/search/shows?q=${encodeURIComponent(q)}`, {signal:findCtl.signal, credentials:"omit", referrerPolicy:"no-referrer"});
    if(!r.ok) throw new Error();
    const list = (await r.json()).map(x=>x && x.show).filter(sh=>sh && Number.isInteger(sh.id)).slice(0,10);
    $("findNote").textContent = list.length ? "Tap a show to add it." : `No shows found for “${q}”. Try a different spelling.`;
    $("findResults").innerHTML = list.map((sh,i)=>{
      const have = Store.get("tvm"+sh.id);
      const year = str(sh.premiered,4);
      const img = safeImg(sh.image && sh.image.medium);
      return `<button type="button" class="result" data-pick="${i}">
        ${img?`<div class="poster" style="background-image:url('${img}')"></div>`:`<div class="poster">No image</div>`}
        <div style="min-width:0"><div class="title">${esc(sh.name)}</div>
        <div class="sub">${esc([year, serviceOf(sh), sh.status==="Ended"?"Ended":sh.status==="Running"?"Airing":""].filter(Boolean).join(" · "))}</div>
        ${have?`<div class="added">✓ On your list</div>`:""}</div></button>`;
    }).join("");
    $("findResults").onclick = ev=>{ const b=ev.target.closest("[data-pick]"); if(b) addShow(list[+b.dataset.pick]); };
  }catch(err){ if(err.name!=="AbortError") $("findNote").textContent="Couldn't reach TVmaze — check your connection and try again."; }
});
function addShow(sh){
  const id="tvm"+sh.id;
  if(Store.get(id)){ hideAll(); openDetail(id); return; }
  const status = STATUS_IDS.has(tab) && tab!=="done" && tab!=="dropped" ? tab : "watching";
  const s = showFromTvmaze(sh, {status});
  if(!s) return;
  Store.write(id, s, true);
  toast(`Added ${s.title}`);
  tab = status; hideAll();
  setTimeout(()=>openDetail(id), 50);
}

/* ---- detail ---- */
function openDetail(id){
  const s=Store.get(id); if(!s) return;
  openId=id; openSeasons.clear();
  $("upS").value=""; $("upE").value=""; $("fNotes").value=s.notes||"";
  $("confirm").classList.remove("show");
  renderDetail();
  $("showSheet").scrollTop=0; show($("showSheet"));
  loadEpisodes(s.tvmazeId,false);
}
function seg(el, items, cur){ el.innerHTML = items.map(([v,l])=>`<button type="button" data-v="${esc(v)}" class="${cur===v?"on":""}">${esc(l)}</button>`).join(""); }
function renderDetail(){
  const s=Store.get(openId); if(!s){ hideAll(); return; }
  const st=stats(s), loading=epLoading.has(s.tvmazeId), c=cacheGet(s.tvmazeId);
  $("dPoster").outerHTML = posterHTML(s,"big").replace('class="poster big"','class="poster big" id="dPoster"');
  $("dTitle").textContent = s.title;
  $("dSub").textContent = [s.year, s.service, c&&c.status==="Ended"?"Ended":c&&c.status==="Running"?"Airing":""].filter(Boolean).join(" · ");
  $("dSummary").textContent = (c&&c.summary)||"";
  $("epStatus").innerHTML = loading&&!st.eps.length ? '<span class="spin"></span>Loading episodes from TVmaze…'
    : !st.eps.length ? "No episodes listed on TVmaze yet."
    : esc(`${st.watched} of ${st.air.length} aired episodes watched`+(st.upcoming[0]?` · next airs ${relD(st.upcoming[0].d)}`:""));
  $("upToRow").style.display = st.eps.length ? "" : "none";
  $("markAllBtn").textContent = `✓ Mark all ${st.unw.length} unwatched episodes watched`;
  $("markAllBtn").style.display = st.unw.length>1 ? "block" : "none";
  $("refreshBtn").innerHTML = loading ?'<span class="spin"></span>Refreshing…' : "↻ Refresh from TVmaze";

  const by={}; st.eps.forEach(ep=>(by[ep.s] ||= []).push(ep));
  const nums=Object.keys(by).map(Number).sort((a,b)=>a-b);
  if(!openSeasons.size && nums.length) openSeasons.add(st.next ? st.next.s : nums.at(-1));
  $("seasons").innerHTML = nums.map(n=>{
    const list=by[n], air=list.filter(aired), w=air.filter(ep=>isW(s,ep)).length;
    return `<details class="season" data-season="${n}" ${openSeasons.has(n)?"open":""}><summary>Season ${n}<span>${w}/${air.length} watched${list.length>air.length?` · ${list.length-air.length} upcoming`:""}</span></summary>
      <div class="body">${air.length?`<div class="tools"><button type="button" data-sall="${n}">Mark season watched</button><button type="button" data-snone="${n}">Clear</button></div>`:""}
      ${list.map(ep=>epRow(s,ep)).join("")}</div></details>`;
  }).join("");

  seg($("fStatus"), STATUSES.map(x=>[x.id,x.label]), s.status);
  seg($("fWho"), [["both","Together"],["a",Store.names.a],["b",Store.names.b]], s.who);
  const auto = autoSvc(s), autoTxt = auto ? `Auto: ${svcName(auto)}${s.service?` (from ${s.service})`:""}` : `Auto: ${s.service||"unknown"} (not a streaming service)`;
  $("fWatch").innerHTML = [["",autoTxt], ...SERVICES].map(([v,l])=>`<option value="${v}" ${s.watchOn===v?"selected":""}>${esc(l)}</option>`).join("");
  $("fRate").innerHTML=[1,2,3,4,5].map(n=>`<button type="button" data-r="${n}" class="${s.rating>=n?"on":""}" aria-label="${n} stars">★</button>`).join("");
}
$("seasons").addEventListener("toggle", e=>{ const d=e.target; if(!d.dataset||!d.dataset.season) return; const n=+d.dataset.season; d.open?openSeasons.add(n):openSeasons.delete(n); }, true);
$("seasons").addEventListener("click", e=>{
  const s=Store.get(openId); if(!s) return;
  const t=e.target.closest("[data-tog]"), a=e.target.closest("[data-sall]"), c=e.target.closest("[data-snone]");
  if(t){ toggle(t.dataset.tog,t.dataset.k); return; }
  if(a){ setWatched(s, epsOf(s).filter(ep=>ep.s===+a.dataset.sall&&aired(ep)), true); return; }
  if(c){ setWatched(s, epsOf(s).filter(ep=>ep.s===+c.dataset.snone), false); }
});
$("fStatus").addEventListener("click", e=>{ const b=e.target.closest("[data-v]"); if(!b) return; Store.write(openId,{status:b.dataset.v}); });
$("fWho").addEventListener("click", e=>{ const b=e.target.closest("[data-v]"); if(!b) return; Store.write(openId,{who:b.dataset.v}); });
$("fWatch").addEventListener("change", e=>Store.write(openId,{watchOn:e.target.value}));
$("markAllBtn").addEventListener("click", ()=>{
  const s=Store.get(openId); if(!s) return;
  const u=stats(s).unw; if(!u.length) return;
  if(!confirm(`Mark all ${u.length} unwatched episodes of ${s.title} as watched?`)) return;
  setWatched(s,u,true); toast(`Marked ${u.length} episodes watched`);
});
$("fRate").addEventListener("click", e=>{ const b=e.target.closest("[data-r]"); if(!b) return; const s=Store.get(openId); const n=+b.dataset.r; Store.write(openId,{rating:(s.rating===n?0:n)}); });
let notesT; $("fNotes").addEventListener("input", ()=>{ clearTimeout(notesT); const id=openId, v=$("fNotes").value; notesT=setTimeout(()=>{ if(Store.get(id) && (Store.get(id).notes||"")!==v) Store.write(id,{notes:v.trim()}); },800); });
$("refreshBtn").addEventListener("click", ()=>{ const s=Store.get(openId); if(s) loadEpisodes(s.tvmazeId,true); });
$("upToBtn").addEventListener("click", ()=>{
  const s=Store.get(openId); if(!s) return;
  const S=parseInt($("upS").value), E=parseInt($("upE").value)||0; if(!(S>=1)){ $("upS").focus(); return; }
  const w={}; epsOf(s).forEach(ep=>{ w[key(ep)] = aired(ep) && (ep.s<S || (ep.s===S && ep.e<=E)); });
  const patch={watched:w}; if(s.status==="next"||s.status==="paused") patch.status="watching";
  openSeasons.clear(); Store.write(s.id,patch);
  const n=Object.values(w).filter(Boolean).length; toast(`Marked ${n} episode${n===1?"":"s"} watched`);
});
$("doneBtn").addEventListener("click", ()=>{
  const s=Store.get(openId), v=$("fNotes").value.trim();
  if(s && (s.notes||"")!==v){ clearTimeout(notesT); Store.write(openId,{notes:v}); }
  hideAll(); render();
});
$("delBtn").addEventListener("click", ()=>$("confirm").classList.add("show"));
$("confirmNo").addEventListener("click", ()=>$("confirm").classList.remove("show"));
$("confirmYes").addEventListener("click", ()=>{ const s=Store.get(openId); if(s){ Store.remove(s.id); toast(`Removed ${s.title}`);} hideAll(); });

/* ---- settings ---- */
function openSettings(){ $("nameA").value=Store.names.a; $("nameB").value=Store.names.b; if(!importing) importMsg(""); paintBackupAge(); renderSvcSettings(); show($("setSheet")); }
$("svcList").addEventListener("change", e=>{
  const m=e.target.closest("[data-mode]"), d=e.target.closest("[data-since]"), u=e.target.closest("[data-until]");
  if(m){
    const prev=Services.get(m.dataset.mode);
    // Switching a current subscription to Cancelled: access usually runs to the next renewal date.
    const until = m.value==="cancelled" ? (prev.mode==="sub" ? nextRenewal(prev.since) : addMonths(todayStr(),1)) : "";
    Services.set(m.dataset.mode, {mode:m.value, since: m.value==="sub" ? todayStr() : "", until});
  }
  if(d && safeDate(d.value)) Services.set(d.dataset.since, {mode:"sub", since:d.value});
  if(u && safeDate(u.value)) Services.set(u.dataset.until, {mode:"cancelled", until:u.value});
  renderSvcSettings();
});
$("settingsBtn").addEventListener("click", openSettings);
$("saveNames").addEventListener("click", ()=>{
  Store.setNames({a:$("nameA").value.trim(), b:$("nameB").value.trim()});
  toast("Names saved");
});
$("exportBtn").addEventListener("click", exportBackup);
$("importBtn").addEventListener("click", ()=>$("importFile").click());
$("importFile").addEventListener("change", e=>{ const f=e.target.files[0]; e.target.value=""; if(f) importFile(f); });

let tt; function toast(m){ const t=$("toast"); t.textContent=m; t.classList.add("show"); clearTimeout(tt); tt=setTimeout(()=>t.classList.remove("show"),1800); }

/* ================= boot ================= */
ls.del("ourshows.sync");   // leftover Firebase settings from the old version
render(); refreshActive();
document.addEventListener("visibilitychange", ()=>{ if(!document.hidden){ render(); refreshActive(); } });
if("serviceWorker" in navigator && location.protocol==="https:") navigator.serviceWorker.register("./sw.js").catch(()=>{});
