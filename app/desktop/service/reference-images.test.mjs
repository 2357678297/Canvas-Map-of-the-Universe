import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import sharp from 'sharp';
import { createReferenceHost } from './reference-host.js';
import { prepareReferences, referenceBudget } from './reference-images.js';
import { defaultReferencePreferences, referencePreferenceError, referencePreferences, REFERENCE_LINK_MINUTES } from '../../shared/reference-preferences.js';

const prefs = { ...defaultReferencePreferences(), targetMB: 2 };
const small = { bytes: await sharp({ create:{ width:32, height:24, channels:4, background:'#25304c80' } }).png().toBuffer(), mime:'image/png' };
const raw = Buffer.alloc(920 * 720 * 4);
for (let i=0; i<raw.length; i++) raw[i] = (i*17 + (i>>>8)) & 255;
const large = { mime:'image/png', name:'test.png', bytes:await sharp(raw,{ raw:{ width:920, height:720, channels:4 } }).png({ compressionLevel:0 }).toBuffer() };
const reserve = async () => {
  const server = createServer(); server.listen(0,'127.0.0.1'); await once(server,'listening');
  const port = server.address().port;
  await new Promise(resolve=>server.close(resolve)); return port;
};

test('reference preferences default to local compression, never an active public host', () => {
  assert.equal(prefs.hostEnabled,false); assert.equal(prefs.compress,true);
  for (const patch of [{port:80},{port:1.1},{targetMB:0},{compress:'false'},{hostEnabled:null},
    {publicBase:'http://example.test'},{publicBase:'https://127.0.0.1'},{publicBase:'https://localhost'},{publicBase:'https://foo.invalid/?a=b'},
    {publicBase:'https://one@images.example.test'},{publicBase:'https://192.168.1.2/share'}]) {
    assert.ok(referencePreferenceError({...prefs,...patch}));
  }
  assert.deepEqual(referencePreferences(null),defaultReferencePreferences());
  assert.equal(referencePreferences({...prefs,publicBase:'https://images.example.test/refs/'}).publicBase,'https://images.example.test/refs');
});

test('reference compression respects the group budget, byte identity, channel order and opacity', async () => {
  const source = [small,large,small,large];
  const snapshot = Buffer.from(large.bytes);
  assert.equal(await prepareReferences(source,{...prefs, compress:false}),source);
  assert.equal((await prepareReferences([small],prefs))[0],small);
  assert.ok(referenceBudget(2,1,true)>referenceBudget(2,1));
  const files = await prepareReferences(source,prefs);
  assert.equal(files[0],small);assert.equal(files[2],small);
  assert.ok(files.reduce((n,row)=>n+row.bytes.toString('base64').length,0)<2_000_000);
  const alpha = data=>sharp(data).extractChannel('alpha').raw().toBuffer();
  for(const row of [files[1],files[3]]) {
    assert.equal(row.name,'test.webp');assert.equal(row.mime,'image/webp');
    assert.equal((await sharp(row.bytes).metadata()).width,920);
    assert.deepEqual(await alpha(row.bytes),await alpha(large.bytes));
  }
  assert.deepEqual(large.bytes,snapshot);
  const ctrl = new AbortController();ctrl.abort();
  await assert.rejects(prepareReferences(source,prefs,{signal:ctrl.signal}), {name:'AbortError'});
});

test('animated formats survive alongside larger images and oversize data has an explicit recovery message', async () => {
  const gif = { mime:'image/gif', bytes:await sharp(Buffer.from([255,0,0,0,255,0]),{raw:{width:1,height:2,channels:3,pageHeight:1}}).gif({delay:[50,50]}).toBuffer() };
  const prepared = await prepareReferences([gif,large],prefs);
  assert.equal(prepared[0],gif);assert.equal((await sharp(prepared[0].bytes).metadata()).pages,2);
  await assert.rejects(prepareReferences([{mime:'image/gif',bytes:Buffer.alloc(2_000_000)}],prefs),{code:'DESKTOP_REFERENCE_COMPRESS'});
  await assert.rejects(prepareReferences([{mime:'image/png',bytes:Buffer.concat([large.bytes.subarray(0,8),Buffer.alloc(2_000_000)])}],prefs),/第 1 张/);
});

test('temporary raster links are read-only, expire, and the host is separate from project APIs', async t => {
  let time = 10;
  const host=createReferenceHost({now:()=>time}); t.after(()=>host.close());
  const settings={...prefs,hostEnabled:true,port:await reserve()};
  await host.configure(settings);
  assert.equal(await host.check(),`http://127.0.0.1:${settings.port}`);
  assert.equal(await host.publish([small],settings,{remote:true}),null);
  assert.equal(await host.publish([{...small,mime:'image/svg+xml'}],settings),null);
  const [a,b]=await host.publish([small,small],settings);
  assert.notEqual(a.url,b.url);assert.equal(a.expiresAt,time+REFERENCE_LINK_MINUTES*60000);
  const response=await fetch(a.url);assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/png');
  assert.match(response.headers.get('cache-control'),/no-store/);assert.deepEqual(Buffer.from(await response.arrayBuffer()),small.bytes);
  const head=await fetch(a.url,{method:'HEAD'});assert.equal(+head.headers.get('content-length'),small.bytes.length);assert.equal(await head.text(),'');
  assert.equal((await fetch(a.url,{method:'POST'})).status,405);
  assert.equal((await fetch(host.status().origin+'/api/desktop/settings')).status,404);
  assert.equal((await fetch(a.url+'?x')).status,404);
  time=a.expiresAt;assert.equal((await fetch(a.url)).status,404);
  const [later]=await host.publish([small],settings);await host.configure({...settings,hostEnabled:false});assert.equal(host.status().running,false);
  await host.configure(settings);assert.equal((await fetch(later.url)).status,404);
});

test('only verified HTTPS mappings may issue remote URLs, and no references enter the mapping probe', async t => {
  let verified=false,origin;
  const host=createReferenceHost({publicRequest:async (url,options)=>{
    assert.equal(options.method,'GET');assert.equal(options.body,undefined);assert.equal(options.headers,undefined);
    assert.ok(url.startsWith('https://images.example.test/forward/r/'));
    if (!verified) return new Response('not connected');
    return fetch(url.replace('https://images.example.test/forward',origin),options);
  }});t.after(()=>host.close());
  const settings={...prefs,hostEnabled:true,port:await reserve(),publicBase:'https://images.example.test/forward'};
  await host.configure(settings);origin=host.status().origin;
  assert.equal(await host.publish([small],settings,{remote:true}),null);
  await assert.rejects(host.publish([small],settings,{remote:true,manual:true}),/未连通/);
  verified=true;const [link]=await host.publish([small],settings,{remote:true});
  assert.ok(link.url.startsWith(settings.publicBase+'/r/'));assert.ok(!link.url.includes('127.0.0.1'));
  const local=link.url.replace(settings.publicBase,origin);
  assert.deepEqual(Buffer.from(await (await fetch(local)).arrayBuffer()),small.bytes);
  await host.configure({...settings,publicBase:''});assert.equal((await fetch(local)).status,404);
  assert.equal(await host.publish([small],settings,{remote:true}),null);
});
