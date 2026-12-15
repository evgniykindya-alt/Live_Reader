importScripts('./ocr-dict.js','./ort/ort.min.js');
ort.env.wasm.wasmPaths=new URL('./ort/',self.location.href).href;
ort.env.wasm.numThreads=1;
ort.env.wasm.proxy=false;
let session;
const cache=[];

function bandsFor(pixels,w,h,guard,ink){
 const rows=new Uint16Array(h);
 for(let y=0;y<h;y++){
  for(let i=(y*w+1)*4,end=((y+1)*w-1)*4;i<end;i+=4){
   if(pixels[i+(ink?2:0)]>200&&(pixels[i-4+(ink?2:0)]<100||pixels[i+4+(ink?2:0)]<100))rows[y]++;
  }
 }
 // Account for persistent background edges on cloth, fences and scenery.
 const sorted=rows.slice().sort();
 const floor=sorted[Math.floor(h*(ink ? .52 : .15))];
 // Uniformly dense edge patterns with no distinct text peak.
 if(guard&&floor>w*.04&&sorted[Math.floor(h*.96)]<floor*1.65)return [];
 const threshold=ink?floor+Math.max(3,Math.round(Math.sqrt(floor)*2)):floor<3?3:floor+Math.max(3,Math.ceil(Math.sqrt(floor)*2));
 const bands=[];
 let start=-1,last=-1;
 for(let y=0;y<h+5;y++){
  if(y<h&&rows[y]>=threshold){
   if(start<0)start=y;
   last=y;
  }else if(start>=0&&y-last>(ink?2:4)){
   if(last-start>=(ink?4:5))bands.push([Math.max(0,start-(ink?4:3)),Math.min(h,last+(ink?5:4))]);
   start=-1;
  }
 }
 return bands.sort((a,b)=>(b[1]-b[0])-(a[1]-a[0])).slice(0,4).sort((a,b)=>a[0]-b[0]);
}

function decode(t){
 const k=t.dims.at(-1);
 if(k!==OCR_DICT.length+1&&k!==OCR_DICT.length+2)throw Error('Размер словаря не совпадает: '+k);
 let text='',sum=0,n=0,prev=-1;
 for(let i=0;i<t.data.length;i+=k){
  let best=0;
  for(let j=1;j<k;j++)if(t.data[i+j]>t.data[i+best])best=j;
  if(best&&best!==prev){text+=OCR_DICT[best-1]??' ';sum+=t.data[i+best];n++;}
  prev=best;
 }
 return {text,confidence:100*sum/Math.max(1,n)};
}

function equalBytes(a,b){
 if(a.length!==b.length)return false;
 for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
 return true;
}
// Allow tiny variations in exposure. A local change to one glyph invalidates the row.
function stableRow(a,b,width){
 if(a.length!==b.length)return false;
 let total=0;
 for(let x=0;x<width;x+=12){
  let changed=0,contrast=0;
  for(let y=0;y<48;y++)for(let i=y*width+x,n=y*width+Math.min(width,x+12);i<n;i++){
   const diff=Math.abs(a[i]-b[i]);
   if(diff>65&&++changed>4)return false;
   contrast+=diff;
  }
  if(contrast>3500)return false;
  total+=contrast;
 }
 return total<a.length*3;
}
async function recognizeRow(pixels,w,{x0,x1,y0,y1},rapid){
 const bh=y1-y0,bw=x1-x0,rw=Math.min(rapid?1280:1600,Math.ceil(48*bw/bh));
 // drawCrop supplies grayscale RGBA. Compare exact model inputs, independent of position.
 const gray=new Uint8Array(48*rw);
 for(let y=0;y<48;y++){
  const offset=((y0+Math.floor(y*bh/48))*w+x0)*4;
  for(let x=0;x<rw;x++)gray[y*rw+x]=pixels[offset+Math.floor(x*bw/rw)*4];
 }
 const hit=cache.find(entry=>equalBytes(entry.gray,gray));
 if(hit)return {...hit.result,cached:true};
 if(rapid){
  const recent=cache.find(e=>e.result.confidence>=94&&performance.now()-e.at<1800&&stableRow(e.gray,gray,rw));
  if(recent)return {...recent.result,cached:true};
 }
 const tw=Math.max(rapid?192:320,Math.ceil(rw/32)*32),plane=48*tw,arr=new Float32Array(plane*3);
 for(let y=0;y<48;y++)for(let x=0;x<rw;x++)arr[y*tw+x]=gray[y*rw+x]/127.5-1;
 arr.copyWithin(plane,0,plane);
 arr.copyWithin(2*plane,0,plane);
 const out=await session.run({[session.inputNames[0]]:new ort.Tensor('float32',arr,[1,3,48,tw])});
 const result=decode(out[session.outputNames[0]]);
 cache.unshift({gray,result,at:performance.now()});
 if(cache.length>8)cache.pop();
 return result;
}

async function recognize({pixels,w,h,guard,rapid,ink}){
 const lines=[],boxes=[],t0=performance.now();
 let regions=bandsFor(pixels,w,h,guard,ink);
 if(!regions.length&&ink){ink=false;regions=bandsFor(pixels,w,h,guard,false);}
 for(const [y0,y1] of regions){
  let left=w,right=0,total=0,peak=0;
  const columns=new Uint16Array(w);
  for(let y=y0;y<y1;y++){
   let n=0;
   for(let x=1;x<w-1;x++){
    const i=(y*w+x)*4;
    if(pixels[i+(ink?2:0)]>200&&(pixels[i-4+(ink?2:0)]<100||pixels[i+4+(ink?2:0)]<100)){
     left=Math.min(left,x);right=Math.max(right,x);columns[x]++;n++;
    }
   }
   total+=n;peak=Math.max(peak,n);
  }
  if(right<=left)continue;
  const height=y1-y0;
  if(rapid&&guard){
   // A single edge far from the letters can expand a short reply to the full width.
   const gap=Math.max(height*1.6,w*.055);
   let prev=left,start=left,weight=0;
   const runs=[];
   for(let x=left;x<=right;x++)if(columns[x]){
    if(x-prev>gap){runs.push({start,end:prev,weight});start=x;weight=0;}
    weight+=columns[x];prev=x;
   }
   runs.push({start,end:right,weight});
   const weak=r=>r.weight<Math.min(total*.08,height*.9)&&r.end-r.start<height*.7;
   while(runs.length>1&&weak(runs[0]))runs.shift();
   while(runs.length>1&&weak(runs.at(-1)))runs.pop();
   left=runs[0].start;right=runs.at(-1).end;
  }
  const center=1-Math.abs((left+right)/w-1);
  const score=(peak+total/height)*(.4+center);
  boxes.push({bbox:{x0:Math.max(0,left-4),x1:Math.min(w,right+5),y0,y1},score});
 }
 if(rapid)boxes.sort((a,b)=>b.score-a.score);
 let deferred=0;
 for(const [i,{bbox,score}] of boxes.entries()){
  if(rapid&&guard&&i>=1&&performance.now()-t0>290&&lines.some(l=>l.confidence>83&&l.text.length>=3)&&
     score<boxes[0].score*(i===1?.09:.22)){
   deferred=boxes.length-i;break;
  }
  const result=await recognizeRow(pixels,w,bbox,rapid);
  if(result.text.trim())lines.push({...result,bbox});
 }
 lines.sort((a,b)=>a.bbox.y0-b.bbox.y0);
 return {deferred,rowHits:lines.filter(l=>l.cached).length,text:lines.map(l=>l.text).join('\n'),confidence:lines.reduce((s,l)=>s+l.confidence,0)/Math.max(1,lines.length),lines};
}
self.onmessage=async({data:m})=>{
 try{
  if(m.init){
   session=await ort.InferenceSession.create(new URL('./inference.onnx',self.location.href).href,{executionProviders:['wasm']});
   postMessage({id:m.id,ok:true});
  }else postMessage({id:m.id,data:await recognize(m)});
 }catch(e){postMessage({id:m.id,error:String(e.message||e)});}
};
