const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ctx=vm.createContext({});vm.runInContext(fs.readFileSync('src/Storage.gs','utf8'),ctx);
const strip=ctx.cleanPhotoJpeg_;
const frame=[255,192,0,11,8,0,10,0,10,1,1,17,0],scan=[255,218,0,8,1,1,0,0,63,0,12,255,0,15,255,217];
const image=[255,216,...frame,...scan];
test('JPEG strips APP metadata and comments and rejects trailing payload and extra scan markers',()=>{
 assert.deepEqual(Array.from(strip([255,216,255,225,0,5,65,66,67,255,254,0,3,65,...frame,...scan])),image);
 assert.throws(()=>strip([...image,99]),/Invalid JPEG/);
 assert.throws(()=>strip([...image.slice(0,-2),255,225,0,3,65,255,217]),/Invalid JPEG/);
 assert.throws(()=>strip([255,216,...frame.slice(0,7),9,0,...frame.slice(9),...scan]),/Invalid JPEG/);
 assert.throws(()=>strip([255,216,255,217]),/Invalid JPEG/);
});
