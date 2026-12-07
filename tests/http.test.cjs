const test=require('node:test'),assert=require('node:assert/strict'),{spawn}=require('node:child_process'),{randomBytes,pbkdf2Sync}=require('node:crypto');
test('HTTP integration: separate sessions, selection, multiple private letters',async()=>{
  const child=spawn(process.execPath,['scripts/preview.cjs'],{env:{...process.env,PORT:'0'},stdio:['ignore','pipe','inherit']});
  try{
    const port=await new Promise((resolve,reject)=>{let out='';child.stdout.on('data',chunk=>{out+=chunk;const m=out.match(/http:\/\/127\.0\.0\.1:(\d+)/);if(m)resolve(m[1]);});child.once('error',reject);child.once('exit',code=>reject(Error('Preview exited '+code)));});
    const base='http://127.0.0.1:'+port,html=await(await fetch(base)).text();assert.ok(html.includes('Santa Mail'));assert.ok(!html.includes("<?!= include_"));
    const invites=await(await fetch(base+'/demo-invites')).json();
    const rpc=async(action,data={},token='')=>await(await fetch(base+'/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,data,token})})).json();
    const key=()=>randomBytes(32).toString('hex');
    const activate=async(i,password)=>{const info=(await rpc('inviteInfo',{invite:invites[i].invite})).data;const verifier=pbkdf2Sync(password,Buffer.from(info.salt,'hex'),310000,32,'sha256').toString('hex');return (await rpc('activatePassword',{invite:invites[i].invite,verifier})).data;};
    const a=await activate(0,'example long password'),b=await activate(1,'another long password');
    assert.notEqual(a.token,b.token);const state=(await rpc('state',{},a.token)).data;const id=state.choices.find(p=>p.name===invites[1].name).id;
    const bInitial=(await rpc('state',{},b.token)).data;assert.equal(bInitial.santa.connected,true);assert.equal(bInitial.santa.newConnection,false);
    for(const text of ['Книга','Настольная игра'])assert.equal((await rpc('sendMessage',{side:'santa',text,requestId:randomBytes(16).toString('hex')},b.token)).ok,true);
    const before=(await rpc('state',{},b.token)).data.santa;
    assert.equal((await rpc('selectRecipient',{recipientId:id},a.token)).ok,true);const bState=(await rpc('state',{},b.token)).data;assert.deepEqual(bState.santa,before);assert.equal(bState.santa.name,null);
    const aInbox=(await rpc('state',{},a.token)).data;assert.equal(aInbox.recipient.messages.length,2);assert.equal(aInbox.santa.messages.length,0);const first=aInbox.recipient.messages[0];assert.equal((await rpc('deleteMessage',{side:'recipient',messageId:first.id},a.token)).ok,false);assert.equal((await rpc('deleteMessage',{side:'santa',messageId:first.id},b.token)).ok,true);assert.equal((await rpc('state',{},a.token)).data.recipient.messages.length,1);assert.equal((await rpc('state',{},key())).ok,false);
  }finally{child.kill();}
});
