const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const context=vm.createContext({});vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/Core.gs'),'utf8'),context);
function makeMock(){
  const tables=Object.fromEntries(['Participants','Assignments','Messages','Sessions'].map(t=>[t,[]]));
  const store={read:t=>structuredClone(tables[t]),insert:(t,r)=>tables[t].push(structuredClone(r)),update:(t,r)=>{const i=tables[t].findIndex(x=>x.id===r.id);if(i<0)throw Error('Not found');tables[t][i]=structuredClone(r);},remove:(t,id)=>{tables[t]=tables[t].filter(r=>r.id!==id);}};
  const photos=new Map();const photoStore={save:(id,contents)=>{photos.set(id,contents);return id;},read:id=>{if(!photos.has(id))throw Error("Missing photo");return photos.get(id);},remove:id=>photos.delete(id)};
  let time=Date.now();const service=context.createMailService_(store,{id:()=>crypto.randomUUID(),token:()=>crypto.randomBytes(32).toString('hex'),hash:v=>crypto.createHash('sha256').update(v).digest('hex')},()=>time,photoStore);
  return {service,tables,photos,advance:ms=>time+=ms,key:()=>crypto.randomBytes(32).toString('hex'),requestId:()=>crypto.randomBytes(16).toString('hex')};
}
module.exports={makeMock};
