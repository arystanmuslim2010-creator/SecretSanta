/** Business logic. Platform-independent: all storage, time and crypto are injected. */
function createMailService_(store, crypto, now, photos) {
  const fail = (message) => { const e = new Error(message); e.publicMessage = message; throw e; };
  const rows = (table) => store.read(table);
  const hash = (value) => crypto.hash(value);
  const keyPattern = /^[a-f0-9]{64}$/;
  const invitePattern = /^SM-[A-F0-9]{32}$/;
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const key = value => clean(value).toLowerCase();
  const normalizedName = value => clean(value).normalize('NFC').toLowerCase();
  const findName = name => rows('Participants').find(p=>normalizedName(p.name)===normalizedName(name));
  const passwordSalt = p => hash('Santa Mail / password v2 / '+p.id);
  const passwordHash = verifier => hash('Santa Mail / password verifier v2 / '+verifier);
  const passwordFields = verifier => ({keyHash:passwordHash(verifier),authMethod:'password',passwordFailures:0,passwordRetryAt:0});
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
  const invitedUser = invite => {
    invite=clean(invite).toUpperCase();
    if(!invitePattern.test(invite))fail('Проверь код приглашения.');
    const p=rows('Participants').find(p=>p.inviteHash===hash(invite)&&!p.keyHash);
    if(!p)fail('Приглашение недействительно или уже использовано.');
    return p;
  };
  const inviteInfo = data => {const p=invitedUser(data.invite);return {name:p.name,salt:passwordSalt(p)};};
  const passwordInfo = data => {
    const name=normalizedName(data.name);
    if(!name||name.length>80)fail('Введи своё имя.');
    const p=findName(name);
    return {salt:p?passwordSalt(p):hash('Santa Mail / password v2 / unknown / '+name)};
  };
  const activatePassword = data => {
    const verifier=key(data.verifier);
    if(!keyPattern.test(verifier))fail('Не удалось создать пароль. Попробуй ещё раз.');
    const p=invitedUser(data.invite);
    store.update('Participants',{...p,inviteHash:'',...passwordFields(verifier)});
    return session(p);
  };
  const loginPassword = data => {
    const name=normalizedName(data.name), verifier=key(data.verifier);
    if(!name||name.length>80||!keyPattern.test(verifier))fail('Неверное имя или пароль.');
    const p=findName(name);
    if(!p||p.authMethod!=='password')fail('Неверное имя или пароль.');
    if((p.passwordRetryAt||0)>now())fail('Слишком много попыток. Попробуй через 3 минуты.');
    if(p.keyHash!==passwordHash(verifier)){
      const failures=(p.passwordRetryAt&&p.passwordRetryAt<=now()?0:(p.passwordFailures||0))+1;
      store.update('Participants',{...p,passwordFailures:failures,passwordRetryAt:failures>=5?now()+180000:0});
      fail('Неверное имя или пароль.');
    }
    if(p.passwordFailures||p.passwordRetryAt)store.update('Participants',{...p,passwordFailures:0,passwordRetryAt:0});
    return session(p);
  };
  const migratePassword = (p,data) => {
    if(p.authMethod==='password')fail('Пароль уже создан.');
    const verifier=key(data.verifier);
    if(!keyPattern.test(verifier))fail('Не удалось создать пароль. Попробуй ещё раз.');
    // Preserve all existing assignments, letters and active sessions; retire the old recovery key.
    store.update('Participants',{...p,...passwordFields(verifier)});
    return state(findUser(p.id));
  };
  const activate = (data) => {
    const invite = clean(data.invite).toUpperCase(); const secret = key(data.secret);
    if (!invitePattern.test(invite) || !keyPattern.test(secret)) fail('Проверь код приглашения.');
    const participants = rows('Participants');
    const p = participants.find(p => p.inviteHash === hash(invite) && !p.keyHash);
    if (!p) fail('Приглашение недействительно или уже использовано.');
    if (participants.some(q => q.keyHash === hash(secret))) fail('Создай новый личный ключ.');
    store.update('Participants', {...p,inviteHash:'',keyHash:hash(secret),authMethod:'key'});
    return session(p);
  };
  const login = data => {
    const secret = key(data.secret);
    if (!keyPattern.test(secret)) fail('Проверь личный ключ.');
    const p = rows('Participants').find(p => p.authMethod!=='password' && p.keyHash === hash(secret));
    if (!p) fail('Проверь личный ключ.');
    return session(p);
  };
  const assignments = () => rows('Assignments');
  // New recipients have a private, stable mailbox even before their Santa confirms the draw.
  // Old assignments retain their original IDs; future assignments claim the pre-existing mailbox ID.
  const mailboxId = recipientId => 'mailbox:' + recipientId;
  const direction = (p, side, all) => {
    if (side === 'santa') return all.find(a => a.recipientId === p.id) || {id:mailboxId(p.id),recipientId:p.id};
    if (side === 'recipient') return all.find(a => a.santaId === p.id) || null;
    fail('Неизвестный почтовый ящик.');
  };
  const role = side => side === 'santa' ? 'recipient' : 'santa';
  const seenField = side => side === 'santa' ? 'seenSanta' : 'seenRecipient';
  const MAX_RECIPIENT_REVEALS = 3;
  const revealCount = p => Math.min(MAX_RECIPIENT_REVEALS, Math.max(0, Number.isInteger(p.recipientRevealCount) ? p.recipientRevealCount : 0));
  const mailbox = (p, side, all, messages) => {
    const a = direction(p,side,all);
    if (!a) return {connected:false,name:null,messages:[],unread:0,newConnection:false};
    const list = messages.filter(m => m.assignmentId === a.id && !m.deleted).sort((x,y)=>x.seq-y.seq);
    const seen = p[seenField(side)] || 0;
    return {connected:true,
      name:null,
      ...(side==='recipient'?{revealRemaining:MAX_RECIPIENT_REVEALS-revealCount(p)}:{}),
      // No assignment IDs, sender IDs, timestamps or account metadata leave the server.
      messages:list.map(m=>({id:m.id,fromMe:m.role===role(side),text:m.text,...(m.photoId?{hasPhoto:true}:{})})),
      unread:list.filter(m=>m.role!==role(side)&&m.seq>seen).length,
      newConnection:false};
  };
  const state = p => {
    const all=assignments(), participants=rows('Participants'), messages=rows('Messages');
    const recipient=mailbox(p,'recipient',all,messages);
    const santa=mailbox(p,'santa',all,messages);
    return {name:p.name,authMethod:p.authMethod==='password'?'password':'key',passwordSalt:passwordSalt(p),recipient,santa,choices:recipient.connected?[]:participants.filter(q=>q.id!==p.id).map(q=>({id:q.id,name:q.name}))};
  };
  const choose = (p,data) => {
    const target=clean(data.recipientId), all=assignments();
    const existing=direction(p,'recipient',all);
    if(existing) { if(existing.recipientId===target) return state(p); fail('Ты уже подтвердил получателя.'); }
    if(target===p.id || !findUser(target) || all.some(a=>a.recipientId===target)) fail('Не удалось подтвердить выбор. Проверь результат жеребьёвки.');
    store.insert('Assignments',{id:mailboxId(target),santaId:p.id,recipientId:target,createdAt:now()});
    return state(p);
  };
  // All non-state RPC calls run under the existing script lock; the count belongs to the account, not the session.
  const revealRecipient = p => {
    const a=direction(p,'recipient',assignments());
    if(!a)fail('Сначала выбери получателя.');
    const count=revealCount(p);
    if(count>=MAX_RECIPIENT_REVEALS)fail('Все три просмотра имени использованы.');
    const target=findUser(a.recipientId);
    if(!target)fail('Участник не найден.');
    store.update('Participants',{...p,recipientRevealCount:count+1});
    return {name:target.name,remaining:MAX_RECIPIENT_REVEALS-count-1};
  };
  const send = (p,data) => {
    const side=clean(data.side), a=direction(p,side,assignments());
    if(!a) fail('Почтовый ящик пока не подключён.');
    const text=clean(data.text), requestId=clean(data.requestId);
    if((!text&&!data.photo)||text.length>2500) fail('Письмо должно содержать от 1 до 2500 символов.');
    if(!/^[a-f0-9]{32}$/.test(requestId)) fail('Не удалось отправить письмо. Повтори попытку.');
    const list=rows('Messages').filter(m=>m.assignmentId===a.id);
    if(list.some(m=>m.role===role(side)&&m.requestId===requestId)) return state(p);
    const sentRecently=list.filter(m=>m.role===role(side)&&now()-m.sentAt<60000).length;
    if(sentRecently>=12) fail('Слишком много писем за минуту. Попробуй чуть позже.');
    const id=crypto.id();
    let photoId='';
    if(data.photo!=null){
      if(!photos||typeof data.photo!=='string'||data.photo.length>1398104||!/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(data.photo))fail('Не удалось обработать фото. Выбери другое изображение.');
      if(list.filter(m=>m.role===role(side)&&m.photoId&&!m.deleted).length>=40)fail('Лимит фотографий в переписке: 40. Удали ненужные фото.');
      try{photoId=photos.save(id,data.photo);}catch(e){fail('Не удалось сохранить фото. Попробуй другое изображение.');}
    }
    try{store.insert('Messages',{id,assignmentId:a.id,role:role(side),text,requestId,seq:list.reduce((n,m)=>Math.max(n,m.seq),0)+1,sentAt:now(),...(photoId?{photoId}:{})});}
    catch(e){if(photoId)try{photos.remove(photoId);}catch{}throw e;}
    return state(p);
  };
  const deleteMessage = (p,data) => {
    const side=clean(data.side), a=direction(p,side,assignments());
    if(!a)fail('Почтовый ящик пока не подключён.');
    const id=clean(data.messageId);
    const m=rows('Messages').find(m=>m.id===id&&m.assignmentId===a.id&&m.role===role(side));
    if(!m)fail('Можно удалить только своё сообщение.');
    // Keep a non-content tombstone for monotonic sequence numbers, read receipts and request deduplication.
    if(m.photoId){try{photos.remove(m.photoId);}catch(e){fail('Не удалось удалить фото. Попробуй ещё раз.');}}
    if(!m.deleted)store.update('Messages',{...m,text:'',photoId:'',deleted:true,deletedAt:now()});
    return state(p);
  };
  const getPhoto = (p,data) => {
    const a=direction(p,clean(data.side),assignments());
    const m=a&&rows('Messages').find(m=>m.id===clean(data.messageId)&&m.assignmentId===a.id&&!m.deleted&&m.photoId);
    if(!m||!photos)fail('Фото недоступно.');
    try{return {photo:photos.read(m.photoId)};}catch(e){fail('Фото недоступно.');}
  };
  const markRead = (p,data) => {
    const side=clean(data.side), a=direction(p,side,assignments());
    if(!a) return state(p);
    const last=clean(data.lastId), field=seenField(side);
    const m=last?rows('Messages').find(m=>m.assignmentId===a.id&&m.id===last):null;
    if(last&&!m) fail('Письмо не найдено.');
    store.update('Participants',{...p,[field]:Math.max(p[field]||0,m?m.seq:0)});
    return state(findUser(p.id));
  };
  const dispatch=(action,data,token)=>{
    data=data&&typeof data==='object'?data:{};
    if(action==='inviteInfo') return inviteInfo(data);
    if(action==='passwordInfo') return passwordInfo(data);
    if(action==='activatePassword') return activatePassword(data);
    if(action==='loginPassword') return loginPassword(data);
    if(action==='activate') return activate(data);
    if(action==='login') return login(data);
    const p=activeUser(token);
    switch(action){
      case 'state': return state(p);
      case 'migratePassword': return migratePassword(p,data);
      case 'selectRecipient': return choose(p,data);
      case 'revealRecipient': return revealRecipient(p);
      case 'getPhoto': return getPhoto(p,data);
      case 'sendMessage': return send(p,data);
      case 'deleteMessage': return deleteMessage(p,data);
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
    store.update('Participants',{...p,keyHash:'',inviteHash:hash(invite),authMethod:'',passwordFailures:0,passwordRetryAt:0});
    rows('Sessions').filter(s=>s.userId===p.id).forEach(s=>store.remove('Sessions',s.id));
    return {name:p.name,invite};
  };
  return {dispatch, provision,reissue};
}
