/* The original skin sounds, word for word as they were in build 263 (0.99.23, commit 08489c6).
   Kept for reference only: the app does not load this file. What it was tuned against and why is in
   docs/notes/look.md, «A quiet sound per skin». */

/* ---------- a quiet sound per skin, only in the full-screen skin view (see «A quiet sound per skin»
   in the notes). Made in the app with Web Audio, no sound files (the CSP keeps media-src 'none'); tuned on the listening
   page «Utseender – lytteside» against measured recordings: every layer comes and goes, nothing is steady, noise beds are
   stereo. Day or night follows the view's light or dark look. Guests come every 2–5 minutes. ---------- */
const SkinSound = (() => {
function makeEngine(ac, dest){
const R=(a,b)=>Array.isArray(a)?a[0]+Math.random()*(a[1]-a[0]):a+Math.random()*(b-a);
const LOOK=.3;
function G(v){const g=ac.createGain();g.gain.value=v;return g}
function F(type,f,q){const x=ac.createBiquadFilter();x.type=type;x.frequency.value=f;if(q)x.Q.value=q;return x}
function PAN(p){if(ac.createStereoPanner){const n=ac.createStereoPanner();n.pan.value=p;return n}return G(1)}
function noiseBuf(brown){const n=ac.sampleRate*3,b=ac.createBuffer(1,n,ac.sampleRate),d=b.getChannelData(0);let last=0;for(let i=0;i<n;i++){const w=Math.random()*2-1;if(brown){last=(last+.02*w)/1.02;d[i]=last*3.5}else d[i]=w}return b}
const white=noiseBuf(false);
// a far-off room: 2.6 s of decaying noise, darker towards the end
const rev=ac.createConvolver();{const n=ac.sampleRate*2.6|0,b=ac.createBuffer(2,n,ac.sampleRate);for(let c=0;c<2;c++){const d=b.getChannelData(c);let lp=0;for(let i=0;i<n;i++){const k=i/n,a=.15+.8*k;lp=lp*a+(Math.random()*2-1)*(1-a);d[i]=lp*Math.pow(1-k,2.5)*2}}rev.buffer=b}
const revOut=G(.55);rev.connect(revOut);revOut.connect(dest);

function newScene(){const sc={bus:G(0),send:G(1),srcs:[],layers:[],guest:null,gEvery:[25,70],t0:ac.currentTime};sc.bus.connect(dest);sc.send.connect(rev);sc.bus.gain.setTargetAtTime(1,ac.currentTime,.4);return sc}
function out(sc,pan,dry,send){const i=G(1),p=PAN(pan);i.connect(p);const d=G(dry);p.connect(d);d.connect(sc.bus);if(send){const s=G(send);p.connect(s);s.connect(sc.send)}return i}
function loopN(sc,chain,g,to){const mg=ac.createChannelMerger(2);
  for(let k=0;k<3;k++){const s=ac.createBufferSource(),sg=G(.7);s.buffer=white;s.loop=true;s.connect(sg);if(k!==1)sg.connect(mg,0,0);if(k!==2)sg.connect(mg,0,1);s.start(sc.t0,Math.random()*2.9);sc.srcs.push(s)}
  let n=mg;for(const c of chain){n.connect(c);n=c}n.connect(g);g.connect(to||sc.bus);return mg}
function oneNoise(dest,at,dur){const s=ac.createBufferSource();s.buffer=white;s.loop=true;s.connect(dest);s.start(at,Math.random()*2.5);s.stop(at+dur);return s}
function click(d,at,peak,freq,ring,q){const s=ac.createBufferSource();s.buffer=white;const g=G(0),len=.001+Math.random()*.002,f=F('bandpass',freq,q||3),tail=G(1);g.gain.setValueAtTime(peak,at);g.gain.setValueAtTime(0,at+len);tail.gain.setValueAtTime(1,at);tail.gain.setTargetAtTime(0,at+len,ring);s.connect(g);g.connect(f);f.connect(tail);tail.connect(d);s.start(at,Math.random()*2.5,len+ring*6)}
function thump(d,at,amp,lpf,len){const f=F('lowpass',lpf,.7),g=G(0);g.gain.setValueAtTime(amp,at);g.gain.setTargetAtTime(0,at,len/3);f.connect(g);g.connect(d);oneNoise(f,at,len*3)}

/* ---- layers ---- */
// wind in gusts: rises, wavers, dies away; silence (or a floor) between
function wind(sc,o){
  const g=G(0),bp=F('bandpass',o.f[0],o.q||.9),lp=F('lowpass',o.lp||2500,.7),to=out(sc,o.pan||0,1,o.send||0);
  loopN(sc,[bp,lp],g,to);if(o.low)loopN(sc,[F('lowpass',200,.7),G(o.low)],g,to);
  let wg=null,wbp=null;if(o.whistle){wg=G(0);wbp=F('bandpass',o.wf||900,14);loopN(sc,[wbp],wg,to)}
  const s={st:'pause',next:sc.t0+R(o.first||[.5,3]),end:0,P:0};
  if(o.floor)g.gain.setTargetAtTime(o.floor*o.lvl,sc.t0,1);
  s.fw=sc.t0+1;
  return{tick(t){
    if(o.floor&&s.st==='pause'&&t>=s.fw){g.gain.setTargetAtTime(o.floor*o.lvl*R(.5,1.3),t,1.2);bp.frequency.setTargetAtTime(o.f[0]*R(.9,1.15),t,1.5);s.fw=t+R(1.5,3)}
    if(t<s.next)return;
    if(s.st==='pause'){s.st='gust';s.P=o.lvl*R(.45,1);s.end=t+R(o.gust)}
    if(t>=s.end){g.gain.setTargetAtTime(o.floor?o.floor*o.lvl*R(.4,1.2):0,t,R(.8,1.6));bp.frequency.setTargetAtTime(o.f[0],t,1.2);if(wg)wg.gain.setTargetAtTime(0,t,.8);s.st='pause';s.next=t+R(o.pause);return}
    const k=R(.45,1),a=s.P*k,str=a/o.lvl;
    g.gain.setTargetAtTime(a,t,R(.25,.7));bp.frequency.setTargetAtTime(o.f[0]+(o.f[1]-o.f[0])*str,t,.5);
    if(wg){wg.gain.setTargetAtTime(str>.6?o.lvl*o.whistle*(str-.5):0,t,.5);wbp.frequency.setTargetAtTime((o.wf||900)*(.85+.3*str),t,.6)}
    s.next=t+R(.3,.9)}};
}
// rustle: leaves, grass or sand grains, in bursts; many small level steps give the texture
function rustle(sc,o){
  const g=G(0),to=out(sc,o.pan||R(-.3,.3),1,o.send||0);
  loopN(sc,o.band.map(b=>F(b[0],b[1],b[2])),g,to);
  const s={on:false,next:sc.t0+R(o.first||[.8,3]),st:0,en:0,step:0};
  return{tick(t){
    if(!s.on){if(t<s.next)return;s.on=true;s.st=s.next;s.en=s.st+R(o.dur);s.step=s.st}
    while(s.step<t+LOOK){const x=s.step;
      if(x>=s.en){g.gain.setTargetAtTime(0,x,.12);s.on=false;s.next=s.en+R(o.gap);return}
      const env=Math.sin(Math.PI*(x-s.st)/(s.en-s.st));
      g.gain.setTargetAtTime(o.lvl*env*Math.pow(Math.random(),o.exp||1.5),x,o.tc);s.step+=R(o.step)}}};
}
// waves: a swell, the lap at the crest, the wash running back; never two alike
function waves(sc,o){
  let next=sc.t0+R(.5,2);
  return{tick(t){while(next<t+LOOK){wave(next);next+=R(o.every)}}};
  function wave(t0){
    const d=out(sc,R(-.5,.5),1,o.send||.15),lp=F('lowpass',o.lp[0],.5),g=G(0);if(o.hp){const h=F('highpass',o.hp,.7);lp.connect(h);h.connect(g)}else lp.connect(g);g.connect(d);
    const A=o.lvl*R(.55,1),r=R(o.rise),w=R(o.wash),pk=o.lp[1]*R(.7,1.1);
    g.gain.setValueAtTime(0,t0);g.gain.linearRampToValueAtTime(A*.45,t0+r);g.gain.linearRampToValueAtTime(A,t0+r+.12);g.gain.setTargetAtTime(0,t0+r+.15,w/3);
    lp.frequency.setValueAtTime(o.lp[0],t0);lp.frequency.linearRampToValueAtTime(o.lp[0]*1.6,t0+r);lp.frequency.linearRampToValueAtTime(pk,t0+r+.1);lp.frequency.setTargetAtTime(o.lp[0],t0+r+.15,w/2.5);
    oneNoise(lp,t0,r+.15+w*2);
    for(let i=0,n=o.bubbles||0;i<n;i++)click(d,t0+r+R(0,w*.7),A*R(.3,1)*.5,R(600,1600),R(.006,.015),6);
  }
}
// swell: a low, slow bed of water between the waves, never silent, never even
function swell(sc,o){
  const g=G(0),lp=F('lowpass',o.lp||280,.5),to=out(sc,0,1,.1);
  loopN(sc,[lp],g,to);let n=sc.t0;
  return{tick(t){if(t<n)return;g.gain.setTargetAtTime(o.lvl*R(.35,1),t,R(1,2));lp.frequency.setTargetAtTime((o.lp||280)*R(.8,1.3),t,1.5);n=t+R(2,4)}};
}
// bed: quiet air of the place (forest air, falling snow, distant valley), drifting a few dB, never silent
function bed(sc,o){const g=G(0),to=out(sc,0,1,o.send||0);loopN(sc,o.band.map(x=>F(x[0],x[1],x[2])),g,to);let n=sc.t0;
  return{tick(t){if(t<n)return;g.gain.setTargetAtTime(o.lvl*Math.pow(10,-R(0,o.vary||8)/20),t,R(1.5,3));n=t+R(2,5)}}}
// sway: grass moving in a breeze: a smooth swell of soft, airy noise, with sparse tiny blade ticks that follow it (no fast flicker, which is heard as static)
function sway(sc,o){const g=G(0),to=out(sc,0,1,o.send||.05);loopN(sc,o.band.map(x=>F(x[0],x[1],x[2])),g,to);
  const s={on:false,next:sc.t0+R(.5,2),st:0,en:0,tk:0};
  return{tick(t){
    if(!s.on){if(t<s.next)return;s.on=true;s.st=s.next;s.en=s.st+R(o.dur);s.tk=s.st;const a=o.lvl*R(.5,1),m=s.st+(s.en-s.st)*R(.35,.6);
      g.gain.setTargetAtTime(a,s.st,(m-s.st)/2.5);g.gain.setTargetAtTime(o.lvl*.08,m,(s.en-m)/2.5)}
    while(s.tk<Math.min(t+LOOK,s.en)){const e=Math.sin(Math.PI*(s.tk-s.st)/(s.en-s.st));if(o.ticks&&Math.random()<e)click(to,s.tk,o.ticks*R(.3,1)*e,R(2500,6500),R(.002,.006),2);s.tk+=-Math.log(1-Math.random())/(o.rate||30)}
    if(t>=s.en){s.on=false;s.next=s.en+R(o.gap)}}};
}
// brook: many small bubbles (short rising blips) over a soft wash, coming and going; far off it is darker
function brook(sc,o){const env=G(0),to=out(sc,R(-.4,.4),1,o.send||.5),lp=F('lowpass',o.lp||1800,.7);lp.connect(env);env.connect(to);
  const w=G(o.wash||.25);loopN(sc,[F('bandpass',500,.7),F('lowpass',900,.7)],w,lp);
  let nb=sc.t0,ne=sc.t0+R(1,4),on=false;
  return{tick(t){
    while(nb<t+LOOK){const os=ac.createOscillator(),g=G(0),f=300*Math.pow(5,Math.random()),d=R(.012,.04),a=R(.15,1)*.5;
      os.frequency.setValueAtTime(f,nb);os.frequency.exponentialRampToValueAtTime(f*R(1.3,1.8),nb+d);
      g.gain.setValueAtTime(0,nb);g.gain.linearRampToValueAtTime(a,nb+.002);g.gain.setTargetAtTime(0,nb+.004,d/3);os.connect(g);g.connect(lp);os.start(nb);os.stop(nb+d+.03);
      nb+=-Math.log(1-Math.random())/(o.rate||45)}
    if(t>=ne){on=!on;env.gain.setTargetAtTime(on?o.lvl*R(.6,1):o.lvl*(o.rest||0),t,R(4,9));ne=t+(on?R(o.on):R(o.off))}}};
}
// puff: wet snow dropping off a branch: a soft, dull puff, no low thump
function puff(sc,o){let next=sc.t0+R(o.first||[3,8]);
  return{tick(t){while(next<t+LOOK){const d=out(sc,R(-.6,.6),1,.25),bp=F('bandpass',R(500,900),.8),lp=F('lowpass',1400,.7),g=G(0),D=R(.25,.5),a=o.lvl*R(.5,1);
    bp.connect(lp);lp.connect(g);g.connect(d);g.gain.setValueAtTime(0,next);g.gain.linearRampToValueAtTime(a,next+D*.3);g.gain.linearRampToValueAtTime(0,next+D);oneNoise(bp,next,D+.05);
    if(Math.random()<.5){const n2=next+D*R(.5,.9),g2=G(0),b2=F('bandpass',R(400,700),.8);b2.connect(g2);g2.connect(d);g2.gain.setValueAtTime(0,n2);g2.gain.linearRampToValueAtTime(a*.4,n2+.05);g2.gain.linearRampToValueAtTime(0,n2+.25);oneNoise(b2,n2,.3)}
    next+=R(o.every)}}}}
// drips: a small rising plink with a soft tap on moss
function drips(sc,o){
  let next=sc.t0+R(o.every);
  return{tick(t){while(next<t+LOOK){drip(next);next+=R(o.every)}}};
  function drip(t){const d=out(sc,R(-.6,.6),1,o.send||.3),os=ac.createOscillator(),g=G(0),f=R(900,1700),a=o.lvl*R(.35,1);
    os.frequency.setValueAtTime(f,t);os.frequency.exponentialRampToValueAtTime(f*1.9,t+.035);
    g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(a,t+.003);g.gain.setTargetAtTime(0,t+.005,.02);
    os.connect(g);g.connect(d);os.start(t);os.stop(t+.2);thump(d,t,a*1.5,450,.015)}
}
// a far creek that comes and goes: bubbly flicker on a slow swell, never steady
function creek(sc,o){
  const fl=G(0),env=G(0),to=out(sc,R(-.5,.5),1,o.send||.5);
  loopN(sc,[F('bandpass',650,.6),F('lowpass',1500,.7),fl],env,to);
  let nf=sc.t0,ne=sc.t0+R(1,4),on=false;
  return{tick(t){
    while(nf<t+LOOK){fl.gain.setTargetAtTime(Math.pow(R(.3,1),2),nf,.015);nf+=R(.025,.06)}
    if(t>=ne){on=!on;env.gain.setTargetAtTime(on?o.lvl*R(.5,1):0,t,R(4,9));ne=t+(on?R(o.on):R(o.off))}}};
}
// stones trickling down a scree: a few clicks, quicker and softer
function stones(sc,o){
  let next=sc.t0+R(o.first||[3,8]);
  return{tick(t){while(next<t+LOOK){fall(next);next+=R(o.every)}}};
  function fall(t){const d=out(sc,R(-.7,.7),1,o.send||.5);let x=t,a=o.lvl;
    for(let i=0,n=3+(Math.random()*6|0);i<n;i++){click(d,x,a*R(.5,1),R(1500,4000),R(.008,.025),4);if(Math.random()<.3)click(d,x+R(.01,.03),a*.4,R(2000,5000),.006,4);x+=R(.06,.28);a*=R(.7,.95)}}
}
// snow sliding off a branch: a soft whoosh, then the thump
function snowfall(sc,o){
  let next=sc.t0+R(o.first||[4,10]);
  return{tick(t){while(next<t+LOOK){fall(next);next+=R(o.every)}}};
  function fall(t){const d=out(sc,R(-.6,.6),1,.2),lp=F('lowpass',2200,.6),g=G(0),dur=R(.5,.9),a=o.lvl*R(.5,1);
    lp.connect(g);g.connect(d);lp.frequency.setValueAtTime(2200,t);lp.frequency.exponentialRampToValueAtTime(300,t+dur);
    g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(a*.2,t+dur*.25);g.gain.linearRampToValueAtTime(0,t+dur);oneNoise(lp,t,dur+.1);
    const tt=t+dur*R(.75,.95);thump(d,tt,a,320,.07);if(Math.random()<.4)thump(d,tt+R(.15,.35),a*.4,380,.05)}
}
// a swirl of wind: a short rising and falling whirl
function swirls(sc,o){
  let next=sc.t0+R(o.first||[4,12]);
  return{tick(t){while(next<t+LOOK){sw(next);next+=R(o.every)}}};
  function sw(t){const d=out(sc,R(-.6,.6),1,.1),bp=F('bandpass',450,2.5),g=G(0),D=R(1.8,3);bp.connect(g);g.connect(d);
    bp.frequency.setValueAtTime(450,t);bp.frequency.linearRampToValueAtTime(R(1100,1500),t+D*.45);bp.frequency.linearRampToValueAtTime(550,t+D);
    g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(o.lvl*R(.6,1),t+D*.45);g.gain.linearRampToValueAtTime(0,t+D);oneNoise(bp,t,D+.1)}
}
// grasshoppers: a few singers, each with bouts and pauses of its own
function chirp(d,at,f,len,pr,a){const os=ac.createOscillator(),g=G(0),am=G(.5),lfo=ac.createOscillator(),lg=G(.5);os.frequency.value=f;lfo.type='square';lfo.frequency.value=pr;lfo.connect(lg);lg.connect(am.gain);os.connect(am);am.connect(g);g.connect(d);
  g.gain.setValueAtTime(0,at);g.gain.linearRampToValueAtTime(a,at+.006);g.gain.setValueAtTime(a,at+len-.012);g.gain.linearRampToValueAtTime(0,at+len);os.start(at);os.stop(at+len+.02);lfo.start(at);lfo.stop(at+len+.02)}
function hopperBout(sc,at,lvl,night){const d=out(sc,R(-.8,.8),1,.15),f=night?R(6200,7200):R(3600,4400),rate=night?R(6.5,8.5):R(3,5.5),dur=night?R(4,12):R(2,7),a=lvl*R(.5,1),pr=R(25,45);let x=at;
  while(x<at+dur){chirp(d,x,f*R(.99,1.01),R(.04,.09),pr,a*R(.8,1));x+=R(.9,1.1)/rate}return dur}
function hoppers(sc,o){const ind=[];for(let i=0;i<o.n;i++)ind.push(sc.t0+R(.5,6));
  return{tick(t){for(let i=0;i<ind.length;i++)while(ind[i]<t+LOOK)ind[i]+=hopperBout(sc,ind[i],o.lvl,o.night)+R(o.gap)}}}

/* ---- rare guests (each returns its length in seconds) ---- */
const guests={
  raven(sc,at){const o=out(sc,R(-.7,.7),.5,.9),lp=F('lowpass',2600,.7);lp.connect(o);const n=1+(Math.random()*3|0);let t0=at;
    for(let k=0;k<n;k++){const d=R(.18,.3),f=R(170,240),os=ac.createOscillator(),mix=G(1),nz=G(.7),am=G(.5),lfo=ac.createOscillator(),lg=G(.5),env=G(0);
      os.type='sawtooth';os.frequency.setValueAtTime(f*.9,t0);os.frequency.linearRampToValueAtTime(f*1.08,t0+d*.3);os.frequency.linearRampToValueAtTime(f*.85,t0+d);
      os.connect(mix);nz.connect(mix);oneNoise(nz,t0,d+.05);
      lfo.type='square';lfo.frequency.value=R(45,70);lfo.connect(lg);lg.connect(am.gain);mix.connect(am);
      for(const[ff,q,a]of[[650,4,1],[1250,5,.7],[2300,6,.3]]){const bp=F('bandpass',ff*R(.92,1.08),q),bg=G(a);am.connect(bp);bp.connect(bg);bg.connect(env)}
      env.connect(lp);env.gain.setValueAtTime(0,t0);env.gain.linearRampToValueAtTime(.32,t0+.015);env.gain.setValueAtTime(.29,t0+d-.05);env.gain.linearRampToValueAtTime(0,t0+d);
      os.start(t0);os.stop(t0+d+.05);lfo.start(t0);lfo.stop(t0+d+.05);t0+=R(.5,.85)}return t0-at+1},
  gull(sc,at){const o=out(sc,R(-.7,.7),.5,.8),n=2+(Math.random()*4|0);let t0=at;
    for(let k=0;k<n;k++){const d=R(.3,.45),f=R(850,1050),os=ac.createOscillator(),bp=F('bandpass',1500,2.5),g=G(0),lf=ac.createOscillator(),lg=G(25);
      os.type='sawtooth';os.frequency.setValueAtTime(f,t0);os.frequency.linearRampToValueAtTime(f*1.45,t0+d*.3);os.frequency.linearRampToValueAtTime(f*.85,t0+d);
      lf.frequency.value=22;lf.connect(lg);lg.connect(os.frequency);os.connect(bp);bp.connect(g);g.connect(o);
      g.gain.setValueAtTime(0,t0);g.gain.linearRampToValueAtTime(.14,t0+.04);g.gain.linearRampToValueAtTime(.1,t0+d*.7);g.gain.linearRampToValueAtTime(0,t0+d);
      os.start(t0);os.stop(t0+d+.05);lf.start(t0);lf.stop(t0+d+.05);t0+=d+R(.12,.35)}return t0-at+1},
  bird(sc,at){const o=out(sc,R(-.6,.6),.6,.35),base=R(3200,4800),motif=[];let t=at;
    for(let i=0,m=3+(Math.random()*3|0);i<m;i++)motif.push([R(.7,1.35),R(.6,1.4),R(.05,.11)]);
    const note=(a,b,d)=>{const os=ac.createOscillator(),g=G(0);os.frequency.setValueAtTime(base*a,t);os.frequency.exponentialRampToValueAtTime(base*b,t+d);g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.07,t+.008);g.gain.setTargetAtTime(0,t+d*.7,d*.15);os.connect(g);g.connect(o);os.start(t);os.stop(t+d+.1)};
    for(let r=0,reps=1+(Math.random()*2|0);r<reps;r++){for(const[a,b,d]of motif){note(a,b,d);t+=d+R(.03,.07)}t+=R(.15,.3)}
    for(let i=0,n=4+(Math.random()*5|0);i<n;i++){note(1.1,1,.035);t+=.05}return t-at+.5},
  owl(sc,at){const o=out(sc,R(-.5,.5),.45,1),lp=F('lowpass',900,.7),f=R(380,430);lp.connect(o);let t=at;
    const hoo=(d,ff,vib)=>{const os=ac.createOscillator(),g=G(0);os.frequency.setValueAtTime(ff,t);os.frequency.linearRampToValueAtTime(ff*.94,t+d);
      if(vib){const l=ac.createOscillator(),lg=G(vib);l.frequency.value=7;l.connect(lg);lg.connect(os.frequency);l.start(t);l.stop(t+d+.1)}
      g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.065,t+Math.min(.08,d*.3));g.gain.setValueAtTime(.065,t+d*.7);g.gain.linearRampToValueAtTime(0,t+d);os.connect(g);g.connect(lp);os.start(t);os.stop(t+d+.05)};
    hoo(.7,f,0);t+=R(2.5,4);hoo(.14,f*.97,0);t+=.4;hoo(.12,f*.95,0);t+=.22;hoo(1.1,f,12);return t+1.5-at},
  bee(sc,at){const d=R(2.2,3.5),dir=Math.random()<.5?-1:1,p=PAN(-.8*dir),g=G(0),lp=F('lowpass',2400,.7),f=R(190,230);
    if(p.pan){p.pan.setValueAtTime(-.8*dir,at);p.pan.linearRampToValueAtTime(.8*dir,at+d)}
    g.gain.setValueAtTime(0,at);g.gain.linearRampToValueAtTime(.05,at+d*.5);g.gain.linearRampToValueAtTime(0,at+d);
    for(const[m,a]of[[1,1],[1.006,.6]]){const os=ac.createOscillator(),og=G(a),lf=ac.createOscillator(),lg=G(6);os.type='sawtooth';
      os.frequency.setValueAtTime(f*m*1.04,at);os.frequency.linearRampToValueAtTime(f*m*.97,at+d*.55);os.frequency.linearRampToValueAtTime(f*m*.95,at+d);
      lf.frequency.value=R(3,6);lf.connect(lg);lg.connect(os.frequency);os.connect(og);og.connect(lp);os.start(at);os.stop(at+d+.05);lf.start(at);lf.stop(at+d+.05)}
    lp.connect(g);g.connect(p);p.connect(sc.bus);return d+.5},
  hopper(sc,at){return hopperBout(sc,at,.05,true)+.5}
};

/* ---- the scenes: SC[skin][mode][version] ---- */
const L={wind,rustle,waves,swell,bed,sway,brook,puff,drips,creek,stones,snowfall,swirls,hoppers};
const leaves=(lvl,gap,dur)=>['rustle',{band:[['highpass',2200,.7],['bandpass',4200,.6]],lvl,step:[.02,.05],tc:.012,dur,gap,send:.35}];
const grass=(lvl,gap,dur)=>['rustle',{band:[['bandpass',1300,.5],['lowpass',2600,.7]],lvl,step:[.08,.2],tc:.08,dur,gap,exp:1,send:.1}];
const grains=(lvl,gap)=>['rustle',{band:[['highpass',4500,.7],['lowpass',11000,.7]],lvl,step:[.006,.018],tc:.003,dur:[.3,1.2],gap,exp:3,send:.05}];
const SC={
 fjell:{dag:{A:{L:[['wind',{lvl:.5,f:[200,650],lp:1500,gust:[3,7],pause:[4,12],floor:.25,low:2.5}]],g:'raven'}},
        natt:{B:{L:[['wind',{lvl:.28,f:[150,400],lp:900,gust:[5,10],pause:[8,18],floor:.3,whistle:.25,wf:600,low:2.5}]]}}},
 fjord:{dag:{B:{L:[['waves',{every:[3,6],lvl:.22,hp:220,lp:[700,3200],rise:[.3,.6],wash:[.8,1.5],bubbles:6,send:.05}],['bed',{band:[['highpass',500,.6],['lowpass',2500,.6]],lvl:.025,vary:6}]],g:'gull'}},
        natt:{B:{L:[['waves',{every:[4,8],lvl:.15,hp:220,lp:[600,2400],rise:[.4,.8],wash:[1,1.8],bubbles:4,send:.05}],['bed',{band:[['highpass',450,.6],['lowpass',2000,.6]],lvl:.018,vary:6}]]}}},
 mose:{dag:{B:{L:[leaves(.4,[2,6],[2,5]),['drips',{every:[1.5,5],lvl:.08}],['bed',{band:[['highpass',1500,.7],['bandpass',4000,.5]],lvl:.05,vary:8}],['wind',{lvl:.1,f:[200,500],lp:1200,gust:[5,12],pause:[4,10],floor:.5}]],g:'bird'}},
       natt:{B:{L:[leaves(.15,[6,15],[2,4]),['drips',{every:[3,8],lvl:.06}],['bed',{band:[['highpass',1500,.7],['bandpass',3500,.5]],lvl:.025,vary:8}],['wind',{lvl:.07,f:[180,450],lp:1000,gust:[5,12],pause:[5,12],floor:.5}]],g:'owl'}}},
 eng:{dag:{B:{L:[['sway',{band:[['highpass',2500,.6],['lowpass',7000,.6]],lvl:.09,dur:[2,5],gap:[1,4],ticks:.05,rate:35}],['hoppers',{n:3,gap:[1,6],lvl:.012}]],g:'bee'}},
      natt:{B:{L:[['sway',{band:[['highpass',2500,.6],['lowpass',6000,.6]],lvl:.035,dur:[2,5],gap:[3,9],ticks:.02,rate:20}],['hoppers',{n:4,gap:[.5,4],lvl:.01,night:true}],['bed',{band:[['lowpass',400,.7]],lvl:.05,vary:6}]]}}},
 bris:{dag:{B:{L:[['wind',{lvl:.4,f:[350,800],lp:3000,gust:[4,10],pause:[1.5,5],floor:.1,whistle:.2}],['swirls',{every:[8,20],lvl:.16}]]}},
       natt:{B:{L:[['wind',{lvl:.25,f:[300,700],lp:2400,gust:[4,10],pause:[1.5,5],floor:.1,whistle:.15}],['swirls',{every:[12,30],lvl:.1}]]}}},
 berg:{dag:{B:{L:[['brook',{lvl:.32,lp:1600,on:[20,40],off:[15,40],rest:.15,rate:45}],['stones',{every:[10,25],lvl:.55}],['wind',{lvl:.25,f:[200,600],lp:1500,gust:[3,7],pause:[8,20],floor:.25,low:2.5}]]}},
       natt:{B:{L:[['brook',{lvl:.25,lp:1300,on:[20,40],off:[20,50],rest:.15,rate:35}],['stones',{every:[25,50],lvl:.33}],['wind',{lvl:.16,f:[150,450],lp:1000,gust:[3,6],pause:[12,30],floor:.3,low:2.5}]]}}},
 sno:{dag:{B:{L:[['bed',{band:[['bandpass',900,.5],['lowpass',2200,.7]],lvl:.022,vary:4}],['puff',{every:[8,18],lvl:.05}]]}},
      natt:{A:{L:[['bed',{band:[['bandpass',800,.5],['lowpass',1800,.7]],lvl:.014,vary:4}],['puff',{every:[30,70],lvl:.035}]]}}},
 sand:{dag:{A:{L:[['bed',{band:[['lowpass',600,.6]],lvl:.12,vary:8}],['rustle',{band:[['highpass',2500,.7],['lowpass',6000,.7]],lvl:.05,step:[.02,.05],tc:.02,dur:[.6,1.8],gap:[2,6],exp:1.5,send:.05}]]}},
       natt:{B:{L:[['bed',{band:[['lowpass',500,.6]],lvl:.08,vary:8}],['rustle',{band:[['highpass',2500,.7],['lowpass',5500,.7]],lvl:.035,step:[.02,.05],tc:.02,dur:[.6,1.8],gap:[3,8],exp:1.5,send:.05}]]}}}
};
function play(skin,mode,ver,gEvery){
  const def=SC[skin][mode][ver],sc=newScene();
  for(const[k,o]of def.L)sc.layers.push(L[k](sc,o));
  if(def.g){sc.guest=guests[def.g];sc.nextGuest=sc.t0+R(gEvery||[20,45])}
  sc.gEvery=gEvery||[25,70];
  return sc;
}
function tick(sc,t){for(const l of sc.layers)l.tick(t);if(sc.guest&&t>=sc.nextGuest){const len=sc.guest(sc,sc.nextGuest+.05);sc.nextGuest=t+len+R(sc.gEvery)}}
function guestNow(sc){if(!sc||!sc.guest)return false;const len=sc.guest(sc,ac.currentTime+.08);sc.nextGuest=Math.max(sc.nextGuest,ac.currentTime+len+R(sc.gEvery));return true}
function stop(sc){const t=ac.currentTime;sc.bus.gain.setTargetAtTime(0,t,.3);sc.send.gain.setTargetAtTime(0,t,.3);sc.layers=[];sc.guest=null;
  setTimeout(()=>{for(const s of sc.srcs){try{s.stop()}catch(e){}}try{sc.bus.disconnect();sc.send.disconnect()}catch(e){}},1800)}
return{SC,play,tick,guestNow,stop,guests};
}

let ac = null, E = null, sc = null, timer = null, cur = null, fadeG = null;
function start(skin, dark){
  stop(true);
  if (state.skinSound === false) return;
  const mode = dark ? 'natt' : 'dag';
  try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch(e){ ac = null; return; }
  try {
    const lim = ac.createDynamicsCompressor();
    lim.threshold.value = -14; lim.knee.value = 8; lim.ratio.value = 4; lim.attack.value = .002; lim.release.value = .15; lim.connect(ac.destination);
    const m = ac.createGain(); m.gain.setValueAtTime(0, ac.currentTime); m.gain.linearRampToValueAtTime(.8, ac.currentTime + 1.5); m.connect(lim); fadeG = m;
    E = makeEngine(ac, m);
    const vs = E.SC[skin] && E.SC[skin][mode];
    if (!vs){ stop(true); return; }
    sc = E.play(skin, mode, Object.keys(vs)[0], [120, 300]);
    E.tick(sc, ac.currentTime);
    timer = setInterval(() => { if (sc && ac) E.tick(sc, ac.currentTime); }, 60);
    cur = {skin, mode};
  } catch(e){ stop(true); }
}
function stop(now){
  clearInterval(timer); timer = null; sc = null; cur = null; E = null;
  if (!ac){ fadeG = null; return; }
  const a = ac; ac = null;
  try { if (now || !fadeG) a.close().catch(() => {}); else { fadeG.gain.setTargetAtTime(0, a.currentTime, .15); setTimeout(() => a.close().catch(() => {}), 700); } } catch(e){}
  fadeG = null;
}
// the phone may start the sound suspended when the hold ends in a timer; any touch in the view resumes it
function resume(){ try { if (ac && !document.hidden && ac.state === 'suspended') ac.resume(); } catch(e){} }
document.addEventListener('visibilitychange', () => {
  if (!ac) return;
  try { if (document.visibilityState === 'hidden') ac.suspend(); else ac.resume(); } catch(e){}
});
// for the smoke test: what is playing
function info(){ return { on: !!ac, state: ac ? ac.state : null, skin: cur && cur.skin, mode: cur && cur.mode, layers: sc ? sc.layers.length : 0, guest: !!(sc && sc.guest) }; }
return { start, stop, resume, info };
})();
