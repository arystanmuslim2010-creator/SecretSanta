const test=require('node:test'),assert=require('node:assert/strict');const {makeMock}=require('../scripts/mock.cjs');
function fixture(){const mock=makeMock(),svc=mock.service;const invites=svc.provision(['Alice','Bob','Carol','Dave']);const accounts=invites.map(i=>{const secret=mock.key(),result=svc.dispatch('activate',{invite:i.invite,secret});return {...result,secret,invite:i.invite};});const call=(i,action,data={})=>svc.dispatch(action,data,accounts[i].token);const target=(i,name)=>call(i,'state').choices.find(p=>p.name===name)?.id;const choose=(i,name)=>call(i,'selectRecipient',{recipientId:target(i,name)});const send=(i,side,text,requestId=mock.requestId())=>call(i,'sendMessage',{side,text,requestId});return {...mock,accounts,call,target,choose,send};}
test('one-time invite and recovery key / separate sessions',()=>{const f=fixture();assert.throws(()=>f.service.dispatch('activate',{invite:f.accounts[0].invite,secret:f.key()}),/использовано/);assert.throws(()=>f.service.dispatch('login',{secret:f.key()}),/ключ/);const s=f.service.dispatch('login',{secret:f.accounts[0].secret});assert.notEqual(s.token,f.accounts[0].token);assert.equal(f.service.dispatch('state',{},s.token).name,'Alice');});
test('reject unauthenticated requests and setup dispatch',()=>{const f=fixture();for(const action of ['state','selectRecipient','sendMessage','markAsRead','logout','provision','reissue'])assert.throws(()=>f.service.dispatch(action,{},f.key()),/Сессия/);assert.throws(()=>f.call(0,'provision'),/Неизвестное/);});
test('assignment uniqueness & no self selection',()=>{const f=fixture();const self=f.tables.Participants[0].id;assert.throws(()=>f.call(0,'selectRecipient',{recipientId:self}),/Не удалось/);f.choose(0,'Bob');assert.throws(()=>f.choose(2,'Bob'),/Не удалось/);assert.throws(()=>f.call(0,'selectRecipient',{recipientId:f.tables.Participants[2].id}),/уже подтвердил/);assert.equal(f.call(0,'state').recipient.connected,true);});
test('anonymous inbox, no connection notice, repeated letters and two isolated conversations',()=>{const f=fixture();f.choose(0,'Bob');f.choose(2,'Alice');f.choose(1,'Carol');const bob=f.call(1,'state');assert.equal(bob.santa.connected,true);assert.equal(bob.santa.newConnection,false);assert.equal(bob.santa.name,null);assert.ok(!JSON.stringify(bob.santa).includes(f.tables.Participants[0].id));assert.ok(!JSON.stringify(bob.santa).includes('Alice'));f.send(1,'santa','First wish https://example.com');f.send(1,'santa','Second wish');f.send(0,'recipient','Clarifying question');f.send(0,'santa','Private wish for Carol');const a=f.call(0,'state');assert.equal(a.recipient.messages.length,3);assert.equal(a.recipient.messages[0].fromMe,false);assert.equal(a.recipient.unread,2);assert.equal(a.santa.messages.length,1);assert.equal(a.santa.messages[0].fromMe,true);assert.equal(f.call(1,'state').santa.messages.length,3);assert.ok(!JSON.stringify(f.call(1,'state')).includes('Private wish'));assert.equal(f.call(3,'state').santa.messages.length,0);assert.equal(f.call(3,'state').recipient.messages.length,0);});
test('reject arbitrary directions and message IDs / read only own mailbox',()=>{const f=fixture();f.choose(0,'Bob');f.choose(2,'Alice');f.send(0,'recipient','Private A');f.send(0,'santa','Private C');assert.throws(()=>f.send(3,'recipient','Intrude'),/не подключён/);assert.throws(()=>f.send(0,'wrong','Intrude'),/Неизвестный/);const other=f.call(0,'state').santa.messages[0].id;assert.throws(()=>f.call(1,'markAsRead',{side:'santa',lastId:other}),/не найдено/);const m=f.call(1,'state').santa.messages[0];const read=f.call(1,'markAsRead',{side:'santa',lastId:m.id});assert.equal(read.santa.unread,0);assert.equal(read.santa.newConnection,false);});
test('message deduplication, limit, raw text safe in storage',()=>{const f=fixture();f.choose(0,'Bob');const request=f.requestId();f.send(0,'recipient','=IMPORTXML("x") <script>alert(1)</script>',request);f.send(0,'recipient','duplicate',request);assert.equal(f.call(1,'state').santa.messages.length,1);assert.equal(f.call(1,'state').santa.messages[0].text,'=IMPORTXML("x") <script>alert(1)</script>');assert.throws(()=>f.send(0,'recipient','  '),/2500/);assert.throws(()=>f.send(0,'recipient','x'.repeat(2501)),/2500/);});
test('logout, expiry, invite recovery revoke sessions without changing assignment',()=>{const f=fixture();f.choose(0,'Bob');f.call(0,'logout');assert.throws(()=>f.call(0,'state'),/Сессия/);const session=f.service.dispatch('login',{secret:f.accounts[0].secret});const invite=f.service.reissue('Alice');assert.throws(()=>f.service.dispatch('state',{},session.token),/Сессия/);assert.throws(()=>f.service.dispatch('login',{secret:f.accounts[0].secret}),/ключ/);const s=f.service.dispatch('activate',{invite:invite.invite,secret:f.key()});assert.equal(f.service.dispatch('state',{},s.token).recipient.connected,true);f.advance(31*86400000);assert.throws(()=>f.service.dispatch('state',{},s.token),/Сессия/);});
test('provision rejects duplicate names atomically before writes',()=>{const f=fixture();assert.throws(()=>f.service.provision(['New','alice']),/Повторяющееся/);assert.equal(f.tables.Participants.length,4);});

const derive=(password,salt)=>require('node:crypto').pbkdf2Sync(password,Buffer.from(salt,'hex'),310000,32,'sha256').toString('hex');
test('password activation: own invite resolves name, personalized salt, login by name and password',()=>{
  const f=makeMock(),s=f.service, [alice,bob]=s.provision(['Алиса','Боб']);
  const a=s.dispatch('inviteInfo',{invite:alice.invite}),b=s.dispatch('inviteInfo',{invite:bob.invite});
  assert.equal(a.name,'Алиса');assert.notEqual(a.salt,b.salt);assert.throws(()=>s.dispatch('inviteInfo',{invite:'SM-'+'0'.repeat(32)}),/недействительно/);
  const pw='моя секретная фраза',v=derive(pw,a.salt);
  const session=s.dispatch('activatePassword',{invite:alice.invite,verifier:v});
  assert.equal(s.dispatch('state',{},session.token).authMethod,'password');assert.throws(()=>s.dispatch('inviteInfo',{invite:alice.invite}),/использовано/);
  assert.equal(s.dispatch('passwordInfo',{name:' аЛиСа '}).salt,a.salt);
  assert.notEqual(s.dispatch('passwordInfo',{name:'Неизвестный'}).salt,a.salt);
  const login=s.dispatch('loginPassword',{name:'АЛИСА',verifier:derive(pw,s.dispatch('passwordInfo',{name:'Алиса'}).salt)});
  assert.equal(login.name,'Алиса');assert.notEqual(login.token,session.token);
  assert.throws(()=>s.dispatch('login',{secret:v}),/ключ/);
  assert.throws(()=>s.dispatch('loginPassword',{name:'Боб',verifier:v}),/Неверное имя/);
  assert.ok(!JSON.stringify(f.tables).includes(pw));assert.ok(!JSON.stringify(f.tables).includes(v));
});
test('legacy migration preserves already active sessions, connections and all letters',()=>{
  const f=fixture();f.choose(0,'Bob');f.choose(1,'Carol');f.choose(2,'Alice');
  f.send(1,'santa','Письмо получателя');f.send(0,'santa','Старый вишлист');
  const old=f.call(0,'state'),v=derive('новая длинная фраза',old.passwordSalt);
  assert.equal(old.authMethod,'key');assert.throws(()=>f.service.dispatch('migratePassword',{verifier:v},f.key()),/Сессия/);
  const updated=f.call(0,'migratePassword',{verifier:v});
  assert.equal(updated.authMethod,'password');assert.deepEqual(updated.santa,old.santa);assert.deepEqual(updated.recipient,old.recipient);
  assert.equal(f.call(0,'state').recipient.connected,true);assert.throws(()=>f.service.dispatch('login',{secret:f.accounts[0].secret}),/ключ/);
  assert.throws(()=>f.call(0,'migratePassword',{verifier:f.key()}),/уже создан/);
  const login=f.service.dispatch('loginPassword',{name:'Alice',verifier:v});
  assert.deepEqual(f.service.dispatch('state',{},login.token).recipient,old.recipient);
});
test('password brute force limit and reset: fifth failure blocks further login temporarily',()=>{
  const f=makeMock(),s=f.service,[p]=s.provision(['Алекс']);const a=s.dispatch('inviteInfo',{invite:p.invite}),v=derive('необычная фраза',a.salt);
  s.dispatch('activatePassword',{invite:p.invite,verifier:v});
  for(let i=0;i<5;i++)assert.throws(()=>s.dispatch('loginPassword',{name:p.name,verifier:f.key()}),/Неверное имя/);
  assert.throws(()=>s.dispatch('loginPassword',{name:p.name,verifier:v}),/3 минуты/);
  f.advance(180001);assert.equal(s.dispatch('loginPassword',{name:p.name,verifier:v}).name,p.name);
  assert.equal(f.tables.Participants[0].passwordFailures,0);
});
test('reissue revokes password login and sessions without deleting assignments',()=>{
  const f=fixture();f.choose(0,'Bob');const v=derive('длинный пароль',f.call(0,'state').passwordSalt);f.call(0,'migratePassword',{verifier:v});
  const invite=f.service.reissue('Alice');assert.throws(()=>f.call(0,'state'),/Сессия/);
  assert.throws(()=>f.service.dispatch('loginPassword',{name:'Alice',verifier:v}),/Неверное имя/);
  const info=f.service.dispatch('inviteInfo',{invite:invite.invite}),next=derive('новый пароль',info.salt);
  const auth=f.service.dispatch('activatePassword',{invite:invite.invite,verifier:next});assert.equal(f.service.dispatch('state',{},auth.token).recipient.connected,true);
});

test('delete own letter for both parties: preserve sequence, remove text, update unread, reject other users and mailboxes',()=>{
  const f=fixture();f.choose(0,'Bob');f.choose(2,'Alice');f.send(1,'santa','keep');f.send(1,'santa','delete me');f.send(0,'santa','private');
  const before=f.call(1,'state'),first=before.santa.messages[0],second=before.santa.messages[1];
  assert.equal(f.call(0,'state').recipient.unread,2);
  assert.throws(()=>f.call(0,'deleteMessage',{side:'recipient',messageId:second.id}),/только своё/);
  assert.throws(()=>f.call(2,'deleteMessage',{side:'recipient',messageId:second.id}),/только своё/);
  assert.throws(()=>f.call(1,'deleteMessage',{side:'recipient',messageId:second.id}),/не подключён/);
  assert.throws(()=>f.service.dispatch('deleteMessage',{side:'santa',messageId:second.id},f.key()),/Сессия/);
  const updated=f.call(1,'deleteMessage',{side:'santa',messageId:second.id});
  assert.deepEqual(updated.santa.messages.map(m=>m.id),[first.id]);
  const receiver=f.call(0,'state');assert.equal(receiver.recipient.unread,1);assert.deepEqual(receiver.recipient.messages.map(m=>m.text),['keep']);
  assert.equal(f.call(0,'state').santa.messages[0].text,'private');
  const tombstone=f.tables.Messages.find(m=>m.id===second.id);assert.equal(tombstone.deleted,true);assert.equal(tombstone.text,'');
  assert.equal(f.call(1,'deleteMessage',{side:'santa',messageId:second.id}).santa.messages.length,1);
  // A read receipt which races deletion remains valid, and a new message has a greater sequence.
  f.call(0,'markAsRead',{side:'recipient',lastId:second.id});f.send(1,'santa','new');
  assert.equal(f.call(0,'state').recipient.unread,1);
  assert.ok(f.tables.Messages.find(m=>m.text==='new').seq>tombstone.seq);
});
test('retries cannot resurrect a deleted letter or evade the per-minute send limit',()=>{
  const f=fixture();f.choose(0,'Bob');const requestId=f.requestId();
  const sent=f.send(0,'recipient','to delete',requestId),id=sent.recipient.messages[0].id;
  f.call(0,'deleteMessage',{side:'recipient',messageId:id});
  f.send(0,'recipient','retry',requestId);assert.equal(f.call(0,'state').recipient.messages.length,0);
  for(let i=0;i<11;i++){const x=f.send(0,'recipient','temp');const last=x.recipient.messages.at(-1);f.call(0,'deleteMessage',{side:'recipient',messageId:last.id});}
  assert.throws(()=>f.send(0,'recipient','too many'),/Слишком много писем/);
});

test('message timestamps are private; sequence and unread counts still work',()=>{
  const f=fixture();f.choose(0,'Bob');
  f.send(0,'recipient','first');f.advance(86400000);f.send(1,'santa','second');f.advance(86400000);f.send(0,'recipient','third');
  for(const [person,side] of [[0,'recipient'],[1,'santa']]){
    const messages=f.call(person,'state')[side].messages;
    assert.deepEqual(messages.map(m=>m.text),['first','second','third']);
    for(const m of messages)assert.deepEqual(Object.keys(m).sort(),['fromMe','id','text']);
    assert.equal(f.call(person,'markAsRead',{side,lastId:messages.at(-1).id})[side].unread,0);
  }
  assert.equal(f.tables.Messages.length,3);
  assert.ok(f.tables.Messages.every(m=>Number.isFinite(m.sentAt)));
});

test('recipient identity is hidden in all normal state and each account has three total name reveals',()=>{
  const f=fixture();
  assert.throws(()=>f.call(0,'revealRecipient'),/Сначала выбери/);
  assert.throws(()=>f.service.dispatch('revealRecipient',{},f.key()),/Сессия/);
  f.choose(0,'Bob');f.choose(1,'Carol');
  const initial=f.call(0,'state');assert.equal(initial.recipient.name,null);assert.deepEqual(Array.from(initial.choices),[]);assert.equal(initial.recipient.revealRemaining,3);
  assert.ok(!JSON.stringify(initial).includes('"Bob"'));
  f.send(0,'recipient','hello');assert.ok(!JSON.stringify(f.call(0,'state')).includes('"Bob"'));
  for(let i=2;i>=0;i--){
    const reveal=f.call(0,'revealRecipient',{recipientId:f.tables.Participants[2].id});
    assert.equal(reveal.name,'Bob');assert.equal(reveal.remaining,i);
    const refreshed=f.call(0,'state');assert.equal(refreshed.recipient.revealRemaining,i);assert.equal(refreshed.recipient.name,null);
  }
  assert.throws(()=>f.call(0,'revealRecipient'),/Все три/);
  const secondSession=f.service.dispatch('login',{secret:f.accounts[0].secret});
  assert.throws(()=>f.service.dispatch('revealRecipient',{},secondSession.token),/Все три/);
  const reissue=f.service.reissue('Alice'),session=f.service.dispatch('activate',{invite:reissue.invite,secret:f.key()});
  assert.throws(()=>f.service.dispatch('revealRecipient',{},session.token),/Все три/);
  assert.equal(f.service.dispatch('state',{},session.token).recipient.messages.length,1);
  assert.equal(f.call(1,'state').recipient.revealRemaining,3);assert.equal(f.call(1,'revealRecipient').name,'Carol');
});

test('always-open Santa mailbox: pre-selection wishes are private and automatically delivered on selection without revealing that event',()=>{
  const f=fixture();
  const first=f.call(1,'state').santa;
  assert.equal(first.connected,true);assert.equal(first.newConnection,false);assert.equal(first.unread,0);
  const request=f.requestId(),one=f.send(1,'santa','queued wish',request).santa.messages[0];
  f.send(1,'santa','retry',request);
  const del=f.send(1,'santa','remove me').santa.messages.at(-1);
  f.call(1,'deleteMessage',{side:'santa',messageId:del.id});
  const two=f.send(1,'santa','another queued wish').santa.messages.at(-1);
  assert.equal(f.tables.Assignments.length,0);
  assert.equal(f.call(0,'state').recipient.connected,false);
  assert.ok(!JSON.stringify(f.call(0,'state')).includes('queued wish'));
  assert.ok(!JSON.stringify(f.call(2,'state')).includes('queued wish'));
  assert.throws(()=>f.call(2,'deleteMessage',{side:'santa',messageId:one.id}),/только своё/);
  assert.throws(()=>f.call(2,'markAsRead',{side:'santa',lastId:one.id}),/не найдено/);
  const before=f.call(1,'state').santa;
  f.choose(0,'Bob');
  assert.deepEqual(f.call(1,'state').santa,before);
  const inbox=f.call(0,'state').recipient;
  assert.deepEqual(Array.from(inbox.messages,m=>m.id),[one.id,two.id]);
  assert.deepEqual(Array.from(inbox.messages,m=>m.fromMe),[false,false]);
  assert.equal(inbox.unread,2);assert.equal(inbox.name,null);assert.equal(inbox.revealRemaining,3);
  assert.equal(f.call(0,'markAsRead',{side:'recipient',lastId:two.id}).recipient.unread,0);
  f.send(0,'recipient','anonymous answer');
  const answer=f.call(1,'state').santa;
  assert.equal(answer.unread,1);assert.equal(answer.newConnection,false);
  assert.deepEqual(Array.from(answer.messages,m=>m.text),['queued wish','another queued wish','anonymous answer']);
  f.call(1,'deleteMessage',{side:'santa',messageId:one.id});assert.equal(f.call(0,'state').recipient.messages.length,2);
  assert.throws(()=>f.choose(2,'Bob'),/Не удалось/);
});
test('legacy assignment IDs and existing history are kept intact during mailbox upgrade',()=>{
  const f=fixture();const alice=f.tables.Participants[0],bob=f.tables.Participants[1];
  const id='old-uuid-format',messageId='old-letter-id';
  f.tables.Assignments.push({id,santaId:alice.id,recipientId:bob.id,createdAt:123});
  f.tables.Messages.push({id:messageId,assignmentId:id,role:'recipient',text:'old wish',requestId:f.requestId(),seq:1,sentAt:123});
  const a=f.call(0,'state'),b=f.call(1,'state');
  assert.equal(a.recipient.messages[0].text,'old wish');assert.equal(b.santa.messages[0].id,messageId);assert.equal(b.santa.newConnection,false);
  f.send(1,'santa','new wish');f.send(0,'recipient','old thread reply');
  assert.equal(f.tables.Assignments[0].id,id);assert.ok(f.tables.Messages.every(m=>m.assignmentId===id));
  assert.deepEqual(Array.from(f.call(0,'state').recipient.messages,m=>m.text),['old wish','new wish','old thread reply']);
});

test('photos: private pending mailbox, no Drive IDs in state, auth and deletion checked',()=>{
 const f=fixture(),photo='/9j/AAAA',req=f.requestId();
 const send=()=>f.call(1,'sendMessage',{side:'santa',text:'',photo,requestId:req});
 const m=send().santa.messages[0];assert.equal(m.hasPhoto,true);assert.equal(m.text,'');
 assert.equal(f.photos.size,1);send();assert.equal(f.photos.size,1);
 assert.deepEqual(Object.keys(m).sort(),['fromMe','hasPhoto','id','text']);
 assert.equal(f.call(1,'getPhoto',{side:'santa',messageId:m.id}).photo,photo);
 assert.throws(()=>f.call(3,'getPhoto',{side:'santa',messageId:m.id}),/недоступно/);
 assert.throws(()=>f.service.dispatch('getPhoto',{side:'santa',messageId:m.id},f.key()),/Сессия/);
 f.choose(0,'Bob');assert.equal(f.call(0,'getPhoto',{side:'recipient',messageId:m.id}).photo,photo);
 assert.throws(()=>f.call(0,'deleteMessage',{side:'recipient',messageId:m.id}),/только своё/);
 f.call(1,'deleteMessage',{side:'santa',messageId:m.id});assert.equal(f.photos.size,0);
 assert.throws(()=>f.call(0,'getPhoto',{side:'recipient',messageId:m.id}),/недоступно/);
 send();assert.equal(f.photos.size,0);
 assert.throws(()=>f.call(1,'sendMessage',{side:'santa',photo:'data:image/svg+xml,xx',requestId:f.requestId()}),/обработать/);
});
