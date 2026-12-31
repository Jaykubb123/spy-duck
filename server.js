// Server-authoritative Spy Duck: the server owns health, damage, cooldowns, items, bots and the clock.
const express=require('express'),app=express(),http=require('http').createServer(app),io=require('socket.io')(http);
const solid=require('./map.json');app.use(express.static(__dirname+'/public'));
const MAX_HP=100,DMG=[25,20],CD=[.5,1,3,3,3],MATCH=180,rooms={};
const rnd=(a,b)=>a+Math.random()*(b-a),clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),num=v=>Number.isFinite(v)?v:0,dist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
function collide(d){d.x=clamp(d.x,-29.5,29.5);d.z=clamp(d.z,-29.5,29.5);
 for(const[,x,z,w,h]of solid){const a=d.x-x,b=d.z-z,px=w/2+.4-Math.abs(a),pz=h/2+.4-Math.abs(b);if(px>0&&pz>0){if(px<pz)d.x+=a<0?-px:px;else d.z+=b<0?-pz:pz;}}}
function wall(o,v){let best=100;for(const[,x,z,w,dp,h]of solid){let a=0,b=best;const lo=[x-w/2,0,z-dp/2],hi=[x+w/2,h,z+dp/2];
 for(let i=0;i<3;i++){let p=(lo[i]-o[i])/v[i],q=(hi[i]-o[i])/v[i];if(p>q)[p,q]=[q,p];a=Math.max(a,p);b=Math.min(b,q);}if(a<=b)best=a;}return best;}
function free(){let p;do{p={x:rnd(-28,28),z:rnd(-28,28)}}while(solid.some(([,x,z,w,d])=>Math.abs(p.x-x)<w/2+1&&Math.abs(p.z-z)<d/2+1));return p;}
const born=()=>({...free(),y:0,r:rnd(-3,3),a:0,hp:MAX_HP,hold:-1,next:0,cd:0,angry:null,wait:rnd(12,28)});
const all=(r,e,m)=>io.to(r.code).emit(e,m),ev=(r,m)=>all(r,'ev',m);
function lobby(r){all(r,'room',{code:r.code,host:r.host,on:r.on,players:Object.entries(r.players).map(([id,p])=>({id,name:p.name}))});}
function start(r){r.on=true;r.left=MATCH;r.items=[];r.smokes=[];r.spawn=0;
 const humans=Object.keys(r.players),list=[...humans];for(let i=humans.length;i<4;i++)list.push('spy');for(let i=0;i<20;i++)list.push('npc');list.sort(()=>Math.random()-.5);
 r.ducks=list.map((k,i)=>({id:i+1,kind:k=='spy'||k=='npc'?k:'player',sid:k,...born()}));
 for(let i=0;i<14;i++)drop(r);
 for(const sid of humans){const d=r.ducks.find(d=>d.sid==sid);Object.assign(r.players[sid],{d,slot:0,inv:[1,1,1],ammo:6,cds:[0,0,0,0,0],boost:0,dash:0,dashCd:0,score:0,last:Date.now()});
  io.to(sid).emit('start',{me:d.id,x:d.x,z:d.z,ids:r.ducks.map(e=>e.id)});}
 lobby(r);}
function drop(r){r.items.push({id:++r.seq,k:Math.random()*3|0,...free()});}
function over(r,msg){if(!r.on)return;r.on=false;all(r,'over',msg);lobby(r);}
function check(r){if(!r.on)return;const alive=Object.values(r.players).filter(p=>p.d&&p.d.hp>0);
 if(alive.length<2){over(r,alive[0]?alive[0].name+' wins: last Spy Duck standing!':'No Spy Duck survived.');}
 else if(r.left<=0){const best=Math.max(...alive.map(p=>p.score)),win=alive.filter(p=>p.score==best);over(r,"Time's up! "+(win.length==1?win[0].name+' wins with '+best+'.':'Draw.'));}}
function hurt(r,v,n,from){if(v.hp<=0||!r.on)return;v.hp=Math.max(0,v.hp-n);
 if(v.kind=='spy'){v.angry=from;v.t=8;}
 if(v.hp)return;v.back=5;v.a=0;v.y=0;v.hold=-1;
 const p=from.kind=='player'&&r.players[from.sid];
 if(v.kind=='player')all(r,'ev',{t:'feed',m:r.players[v.sid].name+' was caught!'});
 if(!p||from===v)return;
 if(v.kind=='npc'){io.to(from.sid).emit('ev',{t:'feed',m:'Oops! That was a normal duck! -15 HP'});hurt(r,from,15,from);}
 else{p.score++;io.to(from.sid).emit('ev',{t:'feed',m:'Spy eliminated!'});}}
function melee(r,d){d.wp=0;ev(r,{t:'atk',id:d.id,w:0});
 for(const o of r.ducks){const dx=o.x-d.x,dz=o.z-d.z,l=Math.hypot(dx,dz);if(o!==d&&o.hp>0&&l<2.3&&(dx*Math.sin(d.r)+dz*Math.cos(d.r))/(l||1)>.4){hurt(r,o,DMG[0],d);
   o.x+=dx/(l||1);o.z+=dz/(l||1);collide(o);if(o.kind=='player')io.to(o.sid).emit('ev',{t:'pos',x:o.x,z:o.z});}}}
function shoot(r,d,t){const a=[d.x,d.y+.75,d.z],v=t.map((n,i)=>n-a[i]),len=Math.hypot(...v)||1;v.forEach((n,i)=>v[i]=n/len||1e-6);
 let best=Math.min(60,wall(a,v)),hit;
 for(const e of r.ducks){if(e===d||e.hp<=0)continue;for(const[up,size]of[[.55,.5],[1.05,.2],[1.42,.28]]){const w=[e.x-a[0],e.y+up-a[1],e.z-a[2]],k=w[0]*v[0]+w[1]*v[1]+w[2]*v[2];
   if(k>0&&k<best&&Math.hypot(...w.map((n,i)=>n-v[i]*k))<size){best=k;hit=e;}}}
 d.wp=1;ev(r,{t:'atk',id:d.id,w:1,a,b:a.map((n,i)=>n+v[i]*best)});if(hit)hurt(r,hit,DMG[1],d);}
function walk(d,dt){const x=d.x+Math.sin(d.r)*3*dt,z=d.z+Math.cos(d.r)*3*dt;d.x=x;d.z=z;d.a=1;collide(d);if(x!=d.x||z!=d.z){d.r+=rnd(2,4);d.next=1;}}
function bot(r,d,dt){d.cd-=dt;d.wait-=dt;const live=r.ducks.filter(e=>e.kind=='player'&&e.hp>0);
 if(d.kind=='spy'){if(!d.angry&&d.wait<=0){const e=live.find(e=>dist(e,d)<13);if(e){d.angry=e;d.t=6;d.sneak=true;d.cd=.7;}}
  const e=d.angry;if(e){d.t-=dt;const far=dist(d,e);
   if(e.hp<=0||d.t<=0||far>20){d.angry=null;d.sneak=false;d.hold=-1;d.wait=rnd(16,30);return;}
   d.r=Math.atan2(e.x-d.x,e.z-d.z);d.hold=far<2.3?0:1;if(far>(d.sneak?2:6))walk(d,dt);else d.a=0;
   if(d.cd<=0&&far<13){d.cd=rnd(1.2,1.9);if(far<2.3)melee(r,d);else if(Math.random()<.65)shoot(r,d,[e.x,e.y+.65,e.z]);else shoot(r,d,[e.x+1.5,e.y+.65,e.z+1.5]);
     if(d.sneak){d.angry=null;d.sneak=false;d.hold=-1;d.wait=rnd(16,30);d.r+=Math.PI;d.next=2;}}return;}}
 d.next-=dt;if(d.next<=0){const q=Math.random();d.a=q<.55?1:q<.72?0:q<.9?2:3;d.next=rnd(.8,3.5);d.r=rnd(-3.14,3.14);}if(d.a==1)walk(d,dt);}
io.on('connection',s=>{let r;
 const enter=(x,name,cb)=>{r=x;r.players[s.id]={name:String(name||'').trim().slice(0,14)||'Duck'};s.join(r.code);cb();lobby(r);};
 s.on('create',(m,cb)=>{if(r||typeof cb!='function')return;let code;do code=String(rnd(0,10000)|0).padStart(4,'0');while(rooms[code]);
  enter(rooms[code]={code,host:s.id,players:{},ducks:[],seq:0},m?.name,cb);});
 s.on('join',(m,cb)=>{if(r||typeof cb!='function')return;const x=rooms[String(m?.code)];
  if(!x||!x.code)return cb('Room not found');if(x.on)return cb('Game already started');if(Object.keys(x.players).length>=10)return cb('Room is full');enter(x,m.name,cb);});
 s.on('start',()=>{if(r&&!r.on&&r.host==s.id&&Object.keys(r.players).length>=2)start(r);});
 const self=()=>{const p=r?.on&&r.players[s.id];return p&&p.d&&p.d.hp>0?p:null;};
 s.on('move',m=>{const p=self();if(!p||!m)return;const d=p.d,now=Date.now(),dt=Math.min(.5,(now-p.last)/1000);p.last=now;
  const max=(p.dash>0?18:p.boost>0?5.5:3)*dt+.7,x=num(m.x),z=num(m.z);
  if(Math.hypot(x-d.x,z-d.z)>max)return s.emit('ev',{t:'pos',x:d.x,z:d.z});
  d.x=x;d.z=z;d.y=clamp(num(m.y),0,2);d.r=num(m.r);d.a=[0,1,2,3].includes(m.a)?m.a:0;collide(d);});
 s.on('dash',()=>{const p=self();if(p&&p.dashCd<=0){p.dash=.3;p.dashCd=2.4;}});
 s.on('slot',i=>{const p=self();if(p&&Number.isInteger(i)&&i>=0&&i<6)p.slot=i;});
 s.on('reload',()=>{const p=self();if(p&&p.ammo<6){p.ammo=6;p.cds[1]=1.2;}});
 s.on('act',m=>{const p=self(),i=p?p.slot-1:-1;if(i<0||!m||p.cds[i]>0)return;const d=p.d,yaw=num(m.yaw);
  if(i==0){d.r=yaw;melee(r,d);}
  else if(i==1){if(!p.ammo||!Array.isArray(m.t))return;p.ammo--;d.r=yaw;shoot(r,d,[0,1,2].map(k=>num(m.t[k])));}
  else{const k=i-2;if(!p.inv[k])return;p.inv[k]--;
   if(k==0)d.hp=Math.min(MAX_HP,d.hp+35);if(k==1)p.boost=6;
   if(k==2){const far=clamp(7+num(m.pitch)*10,3,12),x=clamp(d.x+Math.sin(yaw)*far,-29,29),z=clamp(d.z+Math.cos(yaw)*far,-29,29);ev(r,{t:'throw',id:d.id,x,z});}}
  p.cds[i]=CD[i];check(r);});
 function leave(){if(!r)return;const x=r;r=undefined;s.leave(x.code);const p=x.players[s.id];delete x.players[s.id];if(p?.d){p.d.hp=0;p.d.back=1e9;}
  if(!Object.keys(x.players).length){x.on=false;return delete rooms[x.code];}if(x.host==s.id)x.host=Object.keys(x.players)[0];ev(x,{t:'feed',m:p.name+' left.'});lobby(x);check(x);}
 s.on('leave',leave);s.on('disconnect',leave);});
let then=Date.now();
setInterval(()=>{const now=Date.now(),dt=Math.min(.2,(now-then)/1000);then=now;
 for(const r of Object.values(rooms)){if(!r.on)continue;r.left=Math.max(0,r.left-dt);
  for(const d of r.ducks){if(d.hp<=0){if(d.kind!='player'&&(d.back-=dt)<=0)Object.assign(d,born());}else if(d.kind!='player')bot(r,d,dt);}
  for(const p of Object.values(r.players)){const d=p.d;p.dash-=dt;p.dashCd-=dt;p.boost-=dt;p.cds=p.cds.map(c=>Math.max(0,c-dt));
   d.hold=d.hp<=0||p.slot==0||(p.slot>2&&!p.inv[p.slot-3])?-1:p.slot-1;
   const i=d.hp>0?r.items.findIndex(t=>dist(t,d)<1):-1;if(i>=0){p.inv[r.items[i].k]++;r.items.splice(i,1);}}
  if((r.spawn+=dt)>4){r.spawn=0;if(r.items.length<16)drop(r);}
  // bot roles are never sent, so a modified client cannot tell who is who
  const q=n=>Math.round(n*100)/100,d=r.ducks.map(e=>[e.id,q(e.x),q(e.z),q(e.y),q(e.r),e.a,e.hp,e.hold]);
  for(const[sid,p]of Object.entries(r.players))io.to(sid).emit('snap',{left:r.left,d,items:r.items,me:{hp:p.d.hp,ammo:p.ammo,inv:p.inv,cds:p.cds,score:p.score,boost:p.boost}});
  check(r);}},1000/20);
const PORT=process.env.PORT||3000;http.listen(PORT,()=>console.log('Spy Duck online: http://localhost:'+PORT));
