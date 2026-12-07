const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('src/Index.html','utf8'),client=fs.readFileSync('src/Client.html','utf8'),core=fs.readFileSync('src/Core.gs','utf8');
const match=client.match(/const EN = (\{[\s\S]+?\});\n  const LANG_KEY/);
const en=JSON.parse(match[1]),cyr=/[А-Яа-яЁё]/;
test('English dictionary covers all static user-facing text and accessibility attributes',()=>{
  const visible=[...html.matchAll(/>([^<>]+)</g)].map(m=>m[1].trim()).filter(s=>cyr.test(s));
  const attributes=[...html.matchAll(/(?:aria-label|title|placeholder)="([^"]+)"/g)].map(m=>m[1]).filter(s=>cyr.test(s));
  for(const copy of new Set([...visible,...attributes]))assert.ok(en[copy]&&!cyr.test(en[copy]),'Untranslated: '+copy);
  assert.equal((html.match(/data-lang="en"/g)||[]).length,2);
  assert.equal((html.match(/data-lang="ru"/g)||[]).length,2);
});
test('English dictionary covers server errors, auth validation, dynamic mailbox labels, and deletion',()=>{
  const errors=[...core.matchAll(/fail\('([^']+)'\)/g)].map(m=>m[1]);
  for(const phrase of errors)assert.ok(en[phrase], 'Untranslated error: '+phrase);
  const raw=client.replace(match[0],'');
  const dynamic=[...raw.matchAll(/'([^'\n]*[А-Яа-яЁё][^'\n]*)'/g)].map(m=>m[1].trim())
    .filter(s=>!['Сессия истекла','Новые письма от'].includes(s));
  for(const phrase of new Set(dynamic))assert.ok(en[phrase], 'Untranslated dynamic copy: '+phrase);
  new vm.Script(client.replace(/^<script>\s*/,'').replace(/<\/script>\s*$/,''));
});

test('recipient privacy UI renders generic labels and clears the temporary name',()=>{
  assert.ok(!/\b(?:model\.recipient|box)\.name\b/.test(client),'Recipient names must never be rendered in normal mail UI');
  assert.match(client,/setTimeout\(closeReveal,15000\)/);
  assert.match(client,/say\('revealedName',''\)/);
  assert.match(client,/recipientSelect'\)\.replaceChildren\(\)/);
  assert.match(html,/id="recipientRevealBar"[^>]*hidden/);
  assert.match(html,/id="revealedView" hidden/);
  assert.match(client,/recipient\.revealRemaining>0/);
});

test('Santa interface has no activation status or connection notification',()=>{
  assert.ok(!/newConnection|Санта подключён|Твой Санта ещё в пути|Ожидание подключения/.test(client));
  assert.match(client,/sayUI\('santaStatus','Анонимная переписка'\)/);
  assert.match(client,/show\('connectionBadge',!isSanta\)/);
  assert.match(html,/id="connectionBadge" class="status-pill" hidden/);
});
