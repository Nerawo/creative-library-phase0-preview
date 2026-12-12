// A diagnostic timeout is not evidence of codec incompatibility.
export function observePlayback(video,{signal,isHidden=()=>false,timeoutMs=10000,pollMs=100}={}){
 const start=video.currentTime,supportsFrame=typeof video.requestVideoFrameCallback==="function";
 return new Promise((resolve,reject)=>{
  let frame=null,presented=0,timer,poll,settled=false;
  const finish=(error)=>{
   if(settled)return;settled=true;clearTimeout(timer);clearInterval(poll);
   signal?.removeEventListener("abort",cancel);video.removeEventListener("error",decodeError);
   if(frame!==null)video.cancelVideoFrameCallback?.(frame);
   const result={current_time:video.currentTime,duration:video.duration,presented_frames:presented};
   video.pause();error?reject(error):resolve(result);
  };
  const cancel=()=>finish(Error("session_changed"));
  const decodeError=()=>finish(Error("video_decode_failed_"+(video.error?.code??0)));
  const inspect=()=>{
   if(signal?.aborted)return cancel();
   if(isHidden())return finish(Error("browser_backgrounded"));
   if(video.error)return decodeError();
   if(video.currentTime>start+.05&&(!supportsFrame||presented>0))finish();
  };
  signal?.addEventListener("abort",cancel,{once:true});video.addEventListener("error",decodeError);
  if(supportsFrame)frame=video.requestVideoFrameCallback((_,metadata)=>{presented=metadata.presentedFrames??1;inspect();});
  timer=setTimeout(()=>finish(Error(video.paused?"browser_autopaused":"probe_playback_timeout")),timeoutMs);
  poll=setInterval(inspect,pollMs);inspect();
  if(!settled)try{Promise.resolve(video.play()).catch(finish);}catch(error){finish(error);}
 });
}
