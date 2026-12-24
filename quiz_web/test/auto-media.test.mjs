import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutoMedia,soundClips} from '../public/auto-media.js';

function setup() {
 let next=0;const jobs=new Map(),reports=[],status=[];
 const controller=createAutoMedia({
  wait:(fn,ms)=>{jobs.set(++next,{fn,ms});return next;},cancel:id=>jobs.delete(id),
  report:message=>reports.push(message),update:state=>status.push(state),
 });
 function tick(){const all=[...jobs.values()];jobs.clear();for(const {fn,ms} of all){assert.equal(ms,15000);fn();}}
 return {controller,jobs,reports,status,tick};
}
class Element extends EventTarget {
 plays=[];paused=true;currentTime=0;muted=false;ended=false;autoplay=true;
 play(){this.plays.push([this.src,this.muted,this.currentTime]);if(!this.autoplay&&!this.muted)return Promise.reject(Object.assign(new Error('permission'),{name:'NotAllowedError'}));
  this.paused=false;this.ended=false;return Promise.resolve();}
 pause(){this.paused=true;}
 end(){this.paused=true;this.ended=true;this.dispatchEvent(new Event('ended'));}
 getAttribute(name){return this[name];}
}
test('audio plays shortest to longest, waits 15 seconds, loops the last and cancels on exit',async()=>{
 const {controller,tick,jobs}=setup(),audio=new Element();
 const clips=soundClips({30:'/long',7:'/short',15:'/middle'});
 controller.sync({element:audio,clips,kind:'audio',key:'q1'});
 assert.deepEqual(audio.plays.map(x=>x[0]),['/short']);
 for(const src of ['/middle','/long','/long']){
  audio.end();assert.equal(jobs.size,1);tick();assert.equal(audio.plays.at(-1)[0],src);
 }
 audio.end();controller.stop();tick();assert.equal(jobs.size,0);assert.equal(audio.plays.length,4);assert.equal(audio.paused,true);
});
test('a restricted browser falls back to muted video and repeats without a click',async()=>{
 const {controller,tick,status}=setup(),video=new Element();video.src='/video';video.autoplay=false;
 controller.sync({element:video,clips:[{src:'/video'}],kind:'video',key:'v1'});
 await Promise.resolve();await Promise.resolve();
 assert.deepEqual(video.plays.slice(0,2),[['/video',false,0],['/video',true,0]]);
 video.end();tick();assert.deepEqual(video.plays.at(-1),['/video',true,0]);
 assert.equal(status.at(-1).needsSound,true);
});
test('blocked audio reports the browser restriction and can resume the same fragment when permitted',async()=>{
 const {controller,status}=setup(),audio=new Element();audio.autoplay=false;
 controller.sync({element:audio,clips:[{src:'/clip'}],kind:'audio',key:'a'});
 await Promise.resolve();await Promise.resolve();assert.equal(audio.plays.length,1);assert.equal(status.at(-1).needsSound,true);
 audio.autoplay=true;controller.setPaused(true);controller.setPaused(false);await Promise.resolve();audio.currentTime=4;
 controller.setPaused(true);assert.equal(audio.paused,true);controller.setPaused(false);
 assert.deepEqual(audio.plays.at(-1),['/clip',false,4]);
});
test('late promise settlement for a departed question cannot change the new media status',async()=>{
 const {controller,status}=setup(),audio=new Element();let reject;audio.play=()=>new Promise((resolve,r)=>{reject=r;});
 controller.sync({element:audio,clips:[{src:'/clip'}],kind:'audio',key:'old'});
 const video=new Element();video.src='/video';
 controller.sync({element:video,clips:[{src:'/video'}],kind:'video',key:'new'});
 reject(Object.assign(new Error('permission'),{name:'NotAllowedError'}));
 await Promise.resolve();await Promise.resolve();
 assert.equal(status.at(-1).kind,'video');assert.equal(status.at(-1).needsSound,false);
});

test('a passive TV attempts video sound when allowed without clicking or sending a gesture',async()=>{
 const {controller,status}=setup(),video=new Element();video.src='/video';
 controller.sync({element:video,clips:[{src:'/video'}],kind:'video',key:'without-click'});
 await Promise.resolve();
 assert.deepEqual(video.plays,[['/video',false,0]]);
 assert.equal(status.at(-1).needsSound,false);
});

test('answer video plays once, reports completion and never schedules a replay',async()=>{
 const {controller,jobs,status}=setup(),video=new Element();video.src='/answer';
 const cfg={element:video,clips:[{src:'/answer'}],kind:'video',key:'reveal:q1',once:true};
 controller.sync(cfg);await Promise.resolve();video.end();
 assert.equal(jobs.size,0);assert.equal(status.at(-1).finished,true);
 controller.sync(cfg);controller.setPaused(true);controller.setPaused(false);
 assert.equal(video.plays.length,1);
});

test('missing answer video reports failure without retrying and stale completion is ignored',async()=>{
 const {controller,jobs,status}=setup(),video=new Element();video.src='/answer';
 controller.sync({element:video,clips:[{src:'/answer'}],kind:'video',key:'reveal:q1',once:true});
 video.dispatchEvent(new Event('error'));assert.equal(status.at(-1).failed,true);assert.equal(jobs.size,0);
 video.end();assert.equal(status.at(-1).finished,false);
 controller.setPaused(true);controller.setPaused(false);assert.equal(video.plays.length,1);
});
