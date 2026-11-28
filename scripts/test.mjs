import assert from 'node:assert/strict';
import {parseFeed,toRecords,build,parseBluesky} from './update.mjs';
import {readFileSync} from 'node:fs';
const cfg=JSON.parse(readFileSync(new URL('../config/sources.json',import.meta.url),'utf8'));
const now=Date.parse('2026-12-01T12:00:00Z'),iso=h=>new Date(now-h*36e5).toUTCString();
const rss=items=>`<rss><channel>${items.map(i=>`<item><title><![CDATA[${i.t}]]></title><link>${i.l}</link><pubDate>${iso(i.h)}</pubDate><description><![CDATA[<p>${i.d||''}</p>]]></description></item>`).join('')}</channel></rss>`;
const run=(feed,xml,ex=[])=>build(ex,toRecords(parseFeed(xml),feed,cfg,now),cfg,{},now);
const news={name:'t',kind:'news'},reddit={name:'r',kind:'reddit'};
// 1) classificazione
let a=run(news,rss([{t:'Marvel confirms Avengers: Doomsday cast photo',l:'https://www.marvel.com/a',h:1},{t:'Doomsday Clock: new DC issue',l:'https://x.com/b',h:2},
  {t:'Avengers: Doomsday reportedly adds a surprise villain',l:'https://deadline.com/c',h:3},{t:'Avengers: Doomsday set photos leaked online',l:'https://collider.com/d',h:4},
  {t:'Avengers: Doomsday casting rumor debunked as fake',l:'https://variety.com/e',h:5},{t:'Avengers Doomsday fan art poster',l:'https://screenrant.com/f',h:6}]));
const by=n=>a.find(x=>x.title.includes(n));
assert.equal(a.length,4,'esclusi: Doomsday Clock e fan art');
assert.equal(by('cast photo').label,'CONFERMATO');assert.ok(by('cast photo').score>=90);
assert.equal(by('villain').label,'RUMOR');assert.equal(by('set photos').label,'LEAK');
assert.equal(by('debunked').label,'FAKE');assert.ok(by('debunked').score<=15);
assert.equal(a[0].title.includes('cast photo'),true,'piu recenti per prime');
// 2) dedup: stessa notizia da due fonti -> una card con 2 fonti e punteggio piu alto
const one=run({name:'v',kind:'news'},rss([{t:'Avengers: Doomsday Russo brothers tease new footage',l:'https://screenrant.com/x',h:2}]));
const two=run({name:'v',kind:'news'},rss([{t:'Russo brothers tease new footage for Avengers: Doomsday',l:'https://collider.com/y',h:1}]),one.map(i=>({...i,keys:i.keys,sources:i.sources,flags:i.flags,tier:i.tier,insider:i.insider,toks:i.toks})));
assert.equal(two.length,1);assert.equal(two[0].sources.length,2);assert.ok(two[0].score>one[0].score);assert.equal(two[0].id,one[0].id,'id stabile');
// 3) nessuna ripetizione tra due esecuzioni identiche
const again=run({name:'v',kind:'news'},rss([{t:'Avengers: Doomsday Russo brothers tease new footage',l:'https://screenrant.com/x',h:2}]),one);
assert.equal(again.length,1);
// 4) Reddit: peso basso + Google News: editore dalla <source>
const rd=run(reddit,rss([{t:'Avengers: Doomsday leak: villain reveal?',l:'https://www.reddit.com/r/x/1',h:1}]));assert.equal(rd[0].label,'LEAK');assert.ok(rd[0].score<40);
const gx=`<rss><channel><item><title>Avengers: Doomsday officially confirms release plan - Variety</title><link>https://news.google.com/rss/articles/ABC</link><pubDate>${iso(1)}</pubDate><source url="https://variety.com">Variety</source><description>x</description></item></channel></rss>`;
const g=run({name:'g',kind:'google',tier:50},gx);assert.equal(g[0].label,'CONFERMATO');assert.equal(g[0].source,'Variety');assert.ok(!g[0].title.includes('Variety'));
// 5) Atom + Bluesky
const atom=`<feed><entry><title>Avengers: Doomsday trailer talk</title><link rel="alternate" href="https://www.reddit.com/r/a/2"/><updated>2026-12-01T10:00:00Z</updated><content type="html">&lt;p&gt;hello&lt;/p&gt;</content></entry></feed>`;
const p=parseFeed(atom);assert.equal(p[0].link,'https://www.reddit.com/r/a/2');assert.equal(p[0].summary,'hello');
assert.equal(parseBluesky({posts:[{uri:'at://did:x/app.bsky.feed.post/abc',author:{handle:'a.bsky.social'},record:{text:'Avengers: Doomsday leak?',createdAt:'2026-12-01T10:00:00Z'}}]})[0].link,'https://bsky.app/profile/a.bsky.social/post/abc');
console.log('Tutti i test superati');
