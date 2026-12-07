/** Business logic. Platform-independent: all storage, time and crypto are injected. */
function createMailService_(store, crypto, now) {
  const fail = (message) => { const e = new Error(message); e.publicMessage = message; throw e; };
  const rows = (table) => store.read(table);
  const hash = (value) => crypto.hash(value);
  const keyPattern = /^[a-f0-9]{64}$/;
  const invitePattern = /^SM-[A-F0-9]{32}$/;
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const key = value => clean(value).toLowerCase();
  const findUser = id => rows('Participants').find(p => p.id === id);
  const activeUser = token => {
    if (!keyPattern.test(key(token))) fail('Сессия истекла. Войди снова.');
    const s = rows('Sessions').find(s => s.hash === hash(key(token)) && s.expiresAt > now());
    const p = s && findUser(s.userId);
    if (!p || !p.keyHash) fail('Сессия истекла. Войди снова.');
    return p;
  };
  const session = p => {
    const token = crypto.token();
    store.insert('Sessions', {id:crypto.id(),userId:p.id,hash:hash(token),expiresAt:now()+30*86400000});
    return {token, name:p.name};
  };
  const activate = (data) => {
    const invite = clean(data.invite).toUpperCase(); const secret = key(data.secret);
    if (!invitePattern.test(invite) || !keyPattern.test(secret)) fail('Проверь код приглашения.');
    const participants = rows('Participants');
    const p = participants.find(p => p.inviteHash === hash(invite) && !p.keyHash);
    if (!p) fail('Приглашение недействительно или уже использовано.');
    if (participants.some(q => q.keyHash === hash(secret))) fail('Создай новый личный ключ.');
    store.update('Participants', {...p,inviteHash:'',keyHash:hash(secret)});
    return session(p);
  };
  const login = data => {
    const secret = key(data.secret);
    if (!keyPattern.test(secret)) fail('Проверь личный ключ.');
    const p = rows('Participants').find(p => p.keyHash === hash(secret));
    if (!p) fail('Проверь личный ключ.');
    return session(p);
  };
  const assignments = () => rows('Assignments');
  const direction = (p, side, all) => {
    if (side === 'santa') return all.find(a => a.recipientId === p.id) || null;
    if (side === 'recipient') return all.find(a => a.santaId === p.id) || null;
    fail('Неизвестный почтовый ящик.');
  };
  const role = side => side === 'santa' ? 'recipient' : 'santa';
  const seenField = side => side === 'santa' ? 'seenSanta' : 'seenRecipient';
  const mailbox = (p, side, all, messages, participants) => {
    const a = direction(p,side,all);
    if (!a) return {connected:false,name:null,messages:[],unread:0,newConnection:false};
    const list = messages.filter(m => m.assignmentId === a.id).sort((x,y)=>x.seq-y.seq);
    const seen = p[seenField(side)] || 0;
    return {connected:true,
      name: side === 'recipient' ? participants.find(q=>q.id===a.recipientId).name : null,
      // No assignment IDs, sender IDs or account metadata leave the server.
      messages:list.map(m=>({id:m.id,fromMe:m.role===role(side),text:m.text,sentAt:new Date(m.sentAt).toISOString()})),
      unread:list.filter(m=>m.role!==role(side)&&m.seq>seen).length,
      newConnection:side==='santa'&&!p.santaConnectionSeen};
  };
  const state = p => {
    const all=assignments(), participants=rows('Participants'), messages=rows('Messages');
    const recipient=mailbox(p,'recipient',all,messages,participants);
    const santa=mailbox(p,'santa',all,messages,participants);
    return {name:p.name,recipient,santa,choices:recipient.connected?[]:participants.filter(q=>q.id!==p.id).map(q=>({id:q.id,name:q.name}))};
  };
  const choose = (p,data) => {
    const target=clean(data.recipientId), all=assignments();
    const existing=direction(p,'recipient',all);
    if(existing) { if(existing.recipientId===target) return state(p); fail('Ты уже подтвердил получателя.'); }
    if(target===p.id || !findUser(target) || all.some(a=>a.recipientId===target)) fail('Не удалось подтвердить выбор. Проверь результат жеребьёвки.');
    store.insert('Assignments',{id:crypto.id(),santaId:p.id,recipientId:target,createdAt:now()});
    return state(p);
  };
  const send = (p,data) => {
    const side=clean(data.side), a=direction(p,side,assignments());
    if(!a) fail('Почтовый ящик пока не подключён.');
    const text=clean(data.text), requestId=clean(data.requestId);
    if(!text||text.length>2500) fail('Письмо должно содержать от 1 до 2500 символов.');
    if(!/^[a-f0-9]{32}$/.test(requestId)) fail('Не удалось отправить письмо. Повтори попытку.');
    const list=rows('Messages').filter(m=>m.assignmentId===a.id);
    if(list.some(m=>m.role===role(side)&&m.requestId===requestId)) return state(p);
    const sentRecently=list.filter(m=>m.role===role(side)&&now()-m.sentAt<60000).length;
    if(sentRecently>=12) fail('Слишком много писем за минуту. Попробуй чуть позже.');
    store.insert('Messages',{id:crypto.id(),assignmentId:a.id,role:role(side),text,requestId,seq:list.reduce((n,m)=>Math.max(n,m.seq),0)+1,sentAt:now()});
    return state(p);
  };
  const markRead = (p,data) => {
    const side=clean(data.side), a=direction(p,side,assignments());
    if(!a) return state(p);
    const last=clean(data.lastId), field=seenField(side);
    const m=last?rows('Messages').find(m=>m.assignmentId===a.id&&m.id===last):null;
    if(last&&!m) fail('Письмо не найдено.');
    store.update('Participants',{...p,[field]:Math.max(p[field]||0,m?m.seq:0),santaConnectionSeen:side==='santa'?true:!!p.santaConnectionSeen});
    return state(findUser(p.id));
  };
  const dispatch=(action,data,token)=>{
    data=data&&typeof data==='object'?data:{};
    if(action==='activate') return activate(data);
    if(action==='login') return login(data);
    const p=activeUser(token);
    switch(action){
      case 'state': return state(p);
      case 'selectRecipient': return choose(p,data);
      case 'sendMessage': return send(p,data);
      case 'markAsRead': return markRead(p,data);
      case 'logout': {const s=rows('Sessions').find(s=>s.hash===hash(key(token))); if(s)store.remove('Sessions',s.id);return {ok:true};}
      default: fail('Неизвестное действие.');
    }
  };
  // Owner-only setup, never exposed by the RPC dispatcher.
  const provision = names => {
    const existing=rows('Participants'), taken=new Set(existing.map(p=>p.name.toLocaleLowerCase()));
    const result=[];
    for(const value of names){
      const name=clean(value).normalize('NFC');
      if(!name||name.length>80)fail('Имена должны содержать от 1 до 80 символов.');
      const norm=name.toLocaleLowerCase();
      if(taken.has(norm)) fail('Повторяющееся имя: '+name);
      taken.add(norm);
    }
    for(const value of names){
      const name=clean(value).normalize('NFC'), invite='SM-'+crypto.token().slice(0,32).toUpperCase();
      store.insert('Participants',{id:crypto.id(),name,inviteHash:hash(invite),keyHash:'',seenSanta:0,seenRecipient:0,santaConnectionSeen:false});
      result.push({name,invite});
    }
    return result;
  };
  const reissue = name => {
    const p=rows('Participants').find(q=>q.name.toLocaleLowerCase()===clean(name).normalize('NFC').toLocaleLowerCase());
    if(!p) fail('Участник не найден.');
    const invite='SM-'+crypto.token().slice(0,32).toUpperCase();
    store.update('Participants',{...p,keyHash:'',inviteHash:hash(invite)});
    rows('Sessions').filter(s=>s.userId===p.id).forEach(s=>store.remove('Sessions',s.id));
    return {name:p.name,invite};
  };
  return {dispatch, provision,reissue};
}
