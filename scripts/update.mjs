// DOOMSDAY INTEL - raccoglie, classifica e deduplica le notizie. Nessuna dipendenza, solo Node 20+.
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const UA='Mozilla/5.0 (compatible; DoomsdayIntelBot/1.0)';
const DAY=864e5;
const sha=s=>createHash('sha1').update(s).digest('hex').slice(0,12);

/* ---------- parsing ---------- */
const ENT={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
const dec=s=>s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(m,e)=>e[0]==='#'?String.fromCodePoint(e[1].toLowerCase()==='x'?parseInt(e.slice(2),16):+e.slice(1)):(ENT[e.toLowerCase()]??m));
export const clean=s=>dec(dec((s||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1')).replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim();
const tag=(b,n)=>{const m=b.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`,'i'));return m?m[1]:''};
export function parseFeed(xml){
  const out=[];
  for(const m of xml.matchAll(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi)){
    const b=m[0];
    let link=clean(tag(b,'link'));
    if(!/^https?:/.test(link)){const h=b.match(/<link[^>]*?href="([^"]+)"[^>]*>/i);link=h?dec(h[1]):''}
    const src=b.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/i);
    out.push({title:clean(tag(b,'title')),link,
      date:clean(tag(b,'pubDate')||tag(b,'published')||tag(b,'updated')||tag(b,'dc:date')),
      summary:clean(tag(b,'description')||tag(b,'summary')||tag(b,'content')||tag(b,'media:description')),
      srcName:src?clean(src[2]):'',srcUrl:src?src[1]:''});
  }
  return out;
}
export function parseBluesky(j){
  return (j.posts||[]).map(p=>{const h=p.author?.handle,k=(p.uri||'').split('/').pop(),t=p.record?.text||'';
    return{title:t.slice(0,140),summary:t,link:`https://bsky.app/profile/${h}/post/${k}`,date:p.record?.createdAt||p.indexedAt,srcName:'@'+h,srcUrl:'https://bsky.app'}});
}

/* ---------- rilevanza e segnali (EN/IT/ES/FR di base) ---------- */
export const relevant=t=>/avengers[:\s\-–]*doomsday/i.test(t)||(/doomsday/i.test(t)&&/(avengers|marvel|mcu|doctor doom|russo|downey)/i.test(t));
const R={
  confirm:/\b(officially|official|confirmed?|confirms|announces?|announced|unveils?|ufficiale|ufficialmente|conferma(?:to|ta|no)?|annunciat[oa]|oficial|confirmad[oa]|officiel)\b/i,
  leak:/\b(leaks?|leaked|spoilers?|set photos?|filtrat[oa]|trapelat[oa]|trapelano|filtra|filtraci[oó]n|filtrad[oa])\b/i,
  rumor:/\b(rumou?rs?|reportedly|allegedly|alleged|claims?|sources? (?:say|tell)|insider|speculation|indiscrezion[ei]|voci|pare che|rumores?|supuestamente)\b/i,
  fake:/\b(fake|debunk(?:s|ed)?|hoax|not true|bufala|falso|smentit[oa]|smentisce|desmentid[oa]|faux)\b/i,
  fan:/\b(fan[- ]?(?:art|made|film|trailer|concept)|concept (?:art|trailer)|ai[- ]generated|mockup)\b/i
};
const STOP=new Set('the and for with that this from will new has have are was its about after avengers doomsday marvel che con per una del della nel dei sul alla come con sono'.split(' '));
export const toks=t=>t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9 ]+/g,' ').split(/\s+/).filter(w=>w.length>2&&!STOP.has(w));
export const sim=(a,b)=>{const A=new Set(a),B=new Set(b);let i=0;for(const x of A)if(B.has(x))i++;return i/((A.size+B.size-i)||1)};
const domain=u=>{try{return new URL(u).hostname.replace(/^www\./,'')}catch{return''}};
const tierOf=(cfg,dom,fallback)=>{for(const[d,v]of Object.entries(cfg.tiers))if(dom===d||dom.endsWith('.'+d))return v;return{tier:fallback}};

/* ---------- da elementi grezzi a record ---------- */
export function toRecords(raw,feed,cfg,now){
  const recs=[];
  for(const it of raw){
    let title=it.title,summary=it.summary;
    if(feed.kind==='google')title=title.replace(/\s+-\s+[^-]+$/,'');
    if(summary.toLowerCase().startsWith(title.toLowerCase().slice(0,30)))summary='';
    const text=`${title} ${summary}`;
    if(!relevant(text)||!it.link)continue;
    const t=Date.parse(it.date);const pub=Number.isFinite(t)?Math.min(t,now):now;
    const dom=domain(it.srcUrl)||domain(it.link),ti=tierOf(cfg,dom,feed.tier??50);
    const tier=ti.tier??feed.tier??50;
    if(R.fan.test(text)&&!(tier>=60&&R.fake.test(text)))continue; // fan art / contenuti generati: non sono indiscrezioni (restano solo se una fonte affidabile li smentisce)
    const ins=(cfg.insiders||[]).find(i=>text.toLowerCase().includes(i.name.toLowerCase()));
    const trusted=tier>=60;
    const link=feed.kind==='google'?it.link:it.link.split('#')[0];
    recs.push({title,summary:summary.slice(0,280),published:new Date(pub).toISOString(),updated:new Date(pub).toISOString(),
      source:it.srcName||feed.name,link,tier,kind:ti.kind||feed.kind,
      keys:[sha(feed.kind==='google'?'g:'+toks(title).join(' '):link.replace(/[?].*$/,'').toLowerCase())],
      sources:[{name:it.srcName||feed.name,domain:dom,link,tier}],
      insider:ins?ins.weight:null,
      flags:{confirm:trusted&&R.confirm.test(text),officialConfirm:ti.kind==='official',leak:R.leak.test(text),rumor:R.rumor.test(text)||!!ins,fake:trusted&&R.fake.test(text)},
      toks:toks(title)});
  }
  return recs;
}

/* ---------- fusione (cluster) ---------- */
function mergeInto(a,b){ // a assorbe b
  if(b.tier>a.tier||(b.tier===a.tier&&b.published<a.published)){for(const k of['title','summary','published','source','link','tier','kind','toks'])a[k]=b[k]}
  a.updated=a.updated>b.updated?a.updated:b.updated;
  a.keys=[...new Set([...a.keys,...b.keys])];
  for(const s of b.sources)if(!a.sources.some(x=>x.link===s.link))a.sources.push(s);
  for(const k of Object.keys(a.flags))a.flags[k]=a.flags[k]||b.flags[k];
  if(b.insider!=null)a.insider=a.insider==null?b.insider:Math.max(a.insider,b.insider);
  a.firstSeen=a.firstSeen&&b.firstSeen?(a.firstSeen<b.firstSeen?a.firstSeen:b.firstSeen):(a.firstSeen||b.firstSeen);
  a.id=a.id||b.id; // l'id della notizia gia' nota non cambia mai: niente "NEW" ripetuti
}
export function cluster(existing,fresh,cfg){
  const all=[...existing];
  for(const r of fresh){
    const hit=all.find(c=>c.keys.some(k=>r.keys.includes(k)))||all.find(c=>Math.abs(Date.parse(c.updated)-Date.parse(r.updated))<7*DAY&&sim(c.toks,r.toks)>=cfg.similarity&&c.toks.length>2&&r.toks.length>2);
    if(hit)mergeInto(hit,r);else all.push(r);
  }
  return all;
}

/* ---------- etichetta e attendibilita' ---------- */
export function judge(c){
  const f=c.flags,doms=new Set(c.sources.map(s=>s.domain)).size;
  let score=c.tier*0.7+Math.min(30,10*(doms-1));
  if(f.confirm)score+=10; if(f.rumor)score-=8; if(f.leak)score-=4;
  if(c.insider!=null)score+=(c.insider-50)*0.3;
  let label='RUMOR';
  if(f.fake){label='FAKE';score=Math.min(score,15)}
  else if(f.officialConfirm||(f.confirm&&!f.rumor&&!f.leak&&c.tier>=70)){label='CONFERMATO';score=Math.max(score,f.officialConfirm?90:75)}
  else if(f.leak)label='LEAK';
  c.label=label;c.score=Math.max(5,Math.min(99,Math.round(score)));
  return c;
}

/* ---------- costruzione dell'output ---------- */
export function build(existingItems,fresh,cfg,overrides,now){
  const ex=existingItems.map(i=>({...i,toks:i.toks||toks(i.title)}));
  const fr=fresh.map(r=>({...r,firstSeen:new Date(now).toISOString(),id:r.keys[0]}));
  let all=cluster(ex,fr,cfg).filter(c=>now-Date.parse(c.updated)<cfg.keepDays*DAY);
  all.forEach(c=>{c.id=c.id||c.keys[0];c.firstSeen=c.firstSeen||new Date(now).toISOString();judge(c)});
  for(const c of all){const o=overrides[c.id]||Object.entries(overrides).find(([k,v])=>c.sources.some(s=>s.link.includes(k)))?.[1];
    if(o){if(o.label)c.label=o.label;if(o.score!=null)c.score=o.score;if(o.hide)c.hidden=true}}
  all=all.filter(c=>!c.hidden).sort((a,b)=>Date.parse(b.updated)-Date.parse(a.updated)).slice(0,cfg.maxItems);
  return all;
}
const pub=c=>({id:c.id,title:c.title,summary:c.summary,published:c.published,updated:c.updated,firstSeen:c.firstSeen,
  source:c.source,link:c.link,label:c.label,score:c.score,sourcesCount:c.sources.length,sources:c.sources.map(s=>({name:s.name,link:s.link})),
  _k:c.keys,_t:c.tier,_f:c.flags,_i:c.insider,_s:c.sources});

/* ---------- main ---------- */
async function get(url,asJson){
  const r=await fetch(url,{headers:{'User-Agent':UA,'Accept':'application/rss+xml, application/atom+xml, application/json, text/xml, */*'},signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw new Error('HTTP '+r.status);
  return asJson?r.json():r.text();
}
async function main(){
  const root=fileURLToPath(new URL('..',import.meta.url));
  const cfg=JSON.parse(readFileSync(root+'config/sources.json','utf8'));
  const ov=existsSync(root+'config/overrides.json')?JSON.parse(readFileSync(root+'config/overrides.json','utf8')):{};
  const outPath=root+'data/intel.json';
  const prev=existsSync(outPath)?JSON.parse(readFileSync(outPath,'utf8')):{items:[]};
  const now=Date.now();
  const existing=(prev.items||[]).map(i=>({title:i.title,summary:i.summary,published:i.published,updated:i.updated,firstSeen:i.firstSeen,source:i.source,link:i.link,
    tier:i._t??50,kind:'',id:i.id,keys:i._k||[i.id],sources:i._s||[{name:i.source,domain:'',link:i.link,tier:i._t??50}],insider:i._i??null,flags:i._f||{}}));
  const fresh=[],status=[];
  await Promise.all(cfg.feeds.filter(f=>f.enabled!==false).map(async f=>{
    try{
      const raw=f.type==='bluesky'?parseBluesky(await get(f.url,true)):parseFeed(await get(f.url,false));
      const recs=toRecords(raw,f,cfg,now);fresh.push(...recs);status.push({name:f.name,ok:true,read:raw.length,kept:recs.length});
    }catch(e){status.push({name:f.name,ok:false,error:String(e.message||e).slice(0,80)})}
  }));
  status.sort((a,b)=>a.name.localeCompare(b.name));
  const items=build(existing,fresh,cfg,ov,now).map(pub);
  const same=JSON.stringify(items)===JSON.stringify(prev.items||[]);
  const stale=!prev.generatedAt||now-Date.parse(prev.generatedAt)>7*DAY; // aggiornamento settimanale: tiene attivo il repository
  if(!same||stale)writeFileSync(outPath,JSON.stringify({generatedAt:new Date(now).toISOString(),items,status},null,1));
  console.log(status.map(s=>`${s.ok?'OK ':'ERR'} ${s.name}: ${s.ok?s.read+' letti, '+s.kept+' rilevanti':s.error}`).join('\n'));
  console.log(same&&!stale?'Nessuna novità.':`Scritte ${items.length} notizie.`);
  if(status.length&&status.every(s=>!s.ok))process.exit(1);
}
if(process.argv[1]===fileURLToPath(import.meta.url))main();
