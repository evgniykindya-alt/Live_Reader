importScripts('../ort/ort.min.js','piper_phonemize.js');
ort.env.wasm.wasmPaths=new URL('../ort/',location.href).href;
ort.env.wasm.numThreads=1;
ort.env.wasm.proxy=false;
let engine,ids,session,active;
async function synth({id,text,speed}){
 if(!engine)engine=await createPiperPhonemize({
  locateFile:file=>new URL(file,location.href).href,
  print:line=>ids.push(...JSON.parse(line).phoneme_ids),
  printErr:msg=>console.warn(msg)
 });
 ids=[];
 engine.callMain(['-l','ru','--input',JSON.stringify([{text}]),'--espeak_data','/espeak-ng-data']);
 if(ids.length<3)throw Error('Нет фонем');
 if(active!==id){
  if(session)await session.release();
  active=session=null;
  const res=await (await caches.open('lr-piper-v1')).match(new URL(id+'.onnx',location.href));
  if(!res)throw Error('Голос не установлен');
  session=await ort.InferenceSession.create(await res.arrayBuffer(),{executionProviders:['wasm'],enableCpuMemArena:false,enableMemPattern:false});
  active=id;
 }
 const feeds={input:new ort.Tensor('int64',BigInt64Array.from(ids,BigInt),[1,ids.length]),
  input_lengths:new ort.Tensor('int64',BigInt64Array.of(BigInt(ids.length)),[1]),
  scales:new ort.Tensor('float32',Float32Array.of(.5,1/speed,.333),[3])};
 const {output}=await session.run(feeds);
 const pcm=output.data.slice();
 if(!pcm.length||!Number.isFinite(pcm[0]))throw Error('Нет звука');
 postMessage({pcm},[pcm.buffer]);
}
onmessage=e=>synth(e.data).catch(err=>postMessage({error:String(err)}));
