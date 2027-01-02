// Artwork is printed on the equipment, never drawn over the game canvas.
// All marks are original. The black arc and ochre meridian belong to this crew.
// Mould insert for both sidewalls. Red is raised rubber, green is paint,
// blue is a recess. Wrap once around the bead with both sides reading out.
export function sidewall(T) {
  if(typeof document==='undefined')return null;
  const canvas=document.createElement('canvas');
  canvas.width=1024;canvas.height=64;
  const p=canvas.getContext('2d');
  p.fillStyle='#000';p.fillRect(0,0,1024,64);
  p.fillStyle='#f00';
  p.fillRect(0,6,1024,2);p.fillRect(0,52,1024,2);
  for(let i=0;i<128;i++){
    const x=i*8;
    p.fillRect(x,56,3,i%4?3:6);
    if(i%16===0)p.fillRect(x,0,4,5);
  }
  for(let offset=0;offset<1024;offset+=512){
    p.save();p.translate(offset,0);
    p.fillStyle='#00f';p.fillRect(12,13,121,35);
    p.fillStyle='#f00';p.fillRect(14,15,117,31);
    p.font='bold 22px Arial, sans-serif';p.fillStyle='#00f';
    p.fillText('S3   0 1 7',24,39);
    p.font='bold 32px Arial, sans-serif';p.fillStyle='#f00';
    p.fillText('LOW ORBIT',157,42);
    for(let j=0;j<22;j++){
      const x=366+6*j;
      const y=15+j%3;
      p.beginPath();p.moveTo(x,y);p.lineTo(x+2,y);p.lineTo(x-6,46);p.lineTo(x-9,46);p.fill();
    }
    p.restore();
  }
  p.fillStyle='#0f0';p.fillRect(355,14,8,33);
  const map=new T.CanvasTexture(canvas);
  map.wrapS=T.RepeatWrapping;
  return map;
}
export function labelAtlas(T) {
  if(typeof document==='undefined')return null;
  const canvas=document.createElement('canvas');
  canvas.width=1024;canvas.height=512;
  const p=canvas.getContext('2d'), white='#e4e2d7', black='#18232c',orange='#eb5827', gold='#e6b355';
  function sheet(n,w,h,bg) {
    p.setTransform(1,0,0,1,256*(n%4),n>=4?256:0);
    p.scale(256/w,256/h);rect(0,0,w,h,bg);
  }
  function rect(x,y,w,h,color=black){
    p.fillStyle=color;p.fillRect(x,y,w,h);
  }
  function type(msg,x,y,size,fg=black,bold=true) {
    p.fillStyle=fg;p.font=(bold?'800 ':'500 ')+size+'px Arial, sans-serif';p.fillText(msg,x,y);
  }
  function line(points,colour,width=2){
    p.strokeStyle=colour;p.lineWidth=width;p.beginPath();
    for(const [x,y] of points)p.lineTo(x,y);
    p.stroke();
  }
  function hatch(x,y,w,h,n,color) {
    for(let i=1;i<n;i++)line([[x+i*w/n-h*.2,y+h],[x+i*w/n+h*.2,y]],color,w/n*.62);
  }
  sheet(0,490,68,white);
  rect(4,5,115,58,orange);type('EVA',17,50,43,white);
  type('LIFE SUPPORT',136,38,30);type('P R E S S U R I Z E D',138,60,16);
  [1,1,3,1,2,4,2,3,1,2,1,1,5,1].reduce((x,w,i)=>{
    rect(x,6,w*2,53);return x+w*2+(i%2===0?4:2);
  },380);
  sheet(1,216,278,'#fdf5da');
  rect(0,4,216,37);type('BEFORE LAUNCH',10,31,22,'#f8f5ec');
  const checklist=['Pressure','Coupling','Power','Ignition','Telemetry','Throttle','Clear'];
  checklist.forEach((txt,i)=>{
    const y=64+28*i;
    type(txt.toUpperCase(),12,y+4,16);
    p.lineWidth=1.8;p.strokeStyle=black;p.strokeRect(181,y-10,14,14);
    rect(8,y+11,192,1.2);
    if(i<4)line([[182,y-6],[188,y+2],[200,y-15]],'#385577',3.2);
  });
  rect(4,252,206,22,orange);type('PRIMARY  /  OPS',10,268,15,white);
  sheet(2,312,72,black);
  type('O₂',8,52,46,white);
  for(let j=0;j<15;j++)rect(94+j*12,9,6,50,j<12?'#92d4cd':'#3a464d');
  rect(282,10,17,50,orange);
  sheet(3,344,91,white);
  rect(0,0,79,91,orange);type('!',28,76,81,white);
  type('CAUTION',88,48,47);type('HOT EXHAUST',90,78,28);
  sheet(4,260,84,black);
  type('R C S',12,57,46,white);
  hatch(150,14,100,53,6,gold);
  sheet(5,440,110,white);
  rect(0,0,112,110,orange);type('LO',11,84,67,white);
  rect(124,7,6,96);type('LOW ORBIT',148,56,48);type('F L I G H T   D I V I S I O N',150,90,20);
  sheet(6,440,76,black);
  type('THERMAL',12,46,36,white);type('DO NOT COVER',218,47,25,white);
  hatch(8,57,422,13,28,orange);
  sheet(7,256,256,black);
  p.strokeStyle=gold;p.lineWidth=8;p.beginPath();p.arc(128,128,117,0,Math.PI*2);p.stroke();
  p.beginPath();p.arc(128,277,136,Math.PI*1.28,Math.PI*1.72);p.strokeStyle=white;p.lineWidth=8;p.stroke();
  line([[54,199],[197,61]],orange,13);
  p.fillStyle='#fffce5';p.beginPath();p.arc(156,75,11,0,Math.PI*2);p.fill();
  const atlas=new T.CanvasTexture(canvas);atlas.colorSpace=T.SRGBColorSpace;
  atlas.anisotropy=4;
  return atlas;
}

