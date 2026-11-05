/** Reproducible, silent hand-drawn hero film. Run from the repository root. */
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../api/package.json', import.meta.url));
const sharp = require('sharp');
import { spawn } from 'node:child_process';
import { writeFile, mkdir } from 'node:fs/promises';
import { once } from 'node:events';

sharp.concurrency(1);
sharp.cache(false);
const W = 1280, H = 720, FPS = 12, SECONDS = 20;
let seed = 731;
const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const clamp = n => Math.max(0, Math.min(1, n));
const ease = n => { n = clamp(n); return n * n * (3 - 2 * n); };
const lines = [], washes = [];
function line(points, start, duration, width = 1.6, colour = '#302c29', opacity = .86) {
  const length = points.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);
  lines.push({ points: points.map(p => p.join(',')).join(' '), length, start, duration, width, colour, opacity });
}
function wash(points, colour, start, opacity = .5) {
  washes.push({ points: points.map(p => p.join(',')).join(' '), colour, start, opacity });
}
// Layered irregular pigment blooms; each has its own ragged, translucent wet edge.
const blooms = Array.from({length: 85}, (_, i) => {
  const x = 100 + random() * 1080, y = 115 + random() * 330;
  const radius = 25 + random() * 115;
  const points = Array.from({length: 45}, (_, j) => {
    const a = j / 45 * Math.PI * 2, r = radius * (.67 + random() * .38);
    return [Math.cos(a) * r * 1.65, Math.sin(a) * r * .65];
  }).map(p => p.join(',')).join(' ');
  return {x, y, points, start: .3 + random() * 2.4, opacity: .025 + random() * .045, colour: ['#397c94','#477f9a','#5c97ae','#236a89'][i % 4]};
});
// Far ridges establish depth before the main summit is coloured.
const far = [[-40,434],[47,371],[95,391],[170,285],[211,325],[282,245],[340,318],[404,272],[471,347],[543,300],[630,402],[716,291],[791,336],[868,233],[943,320],[1000,287],[1080,361],[1166,281],[1320,421]];
line(far, 7.5, 3.5, 1.2, '#565d57', .65);
wash([...far,[1320,515],[-40,515]], '#879c92', 10, .28);
const mountain = [[242,489],[314,416],[360,398],[411,320],[442,329],[509,230],[536,242],[622,105],[667,183],[698,174],[747,261],[776,252],[839,338],[888,358],[964,473]];
line(mountain, 2.8, 3.1, 2.1);
wash([...mountain,[242,489]], '#8a9990', 6.1, .55);
wash([[622,105],[641,233],[686,320],[748,402],[821,456],[964,473],[888,358],[839,338],[776,252],[747,261],[698,174],[667,183]], '#526a70', 6.8, .44);
const snow = [[509,230],[536,242],[622,105],[667,183],[698,174],[747,261],[708,240],[687,251],[656,211],[645,237],[617,200],[593,246],[573,227],[548,267]];
wash(snow, '#fff5dc', 6.3, .95);
line(snow.slice(6).concat([snow[0]]), 5.3, 1.2, 1.4);
for (const p of [ [[622,112],[606,175],[617,200]], [[641,158],[645,193],[668,227]], [[536,247],[496,321],[471,340],[435,413]], [[590,249],[566,312],[577,329],[536,401],[517,448]], [[688,263],[714,317],[703,332],[762,412]], [[774,285],[799,351],[841,390]] ]) line(p, 5.2 + random()*1.4, 1.5, 1.1);
// Fine engraved hatching follows the folds of the mountain.
for (let i=0;i<65;i++) {
 const x=365+random()*510, y=355+random()*90;
 line([[x,y],[x-5-random()*13,y+10+random()*20]], 7+random()*2, .55, .65, '#3f4945', .36);
}
const hills = [
 [[-40,500],[85,453],[166,476],[252,442],[345,469],[455,436],[563,479],[650,468],[768,485],[895,438],[1020,458],[1150,420],[1320,480]],
 [[-40,568],[104,516],[219,532],[338,498],[458,542],[569,518],[700,548],[821,511],[939,537],[1081,485],[1198,516],[1320,493]],
 [[-40,655],[113,601],[264,624],[393,578],[532,615],[696,587],[818,627],[975,583],[1117,601],[1320,549]],
];
hills.forEach((p,i) => { line(p, 9+i*1.3, 2.5, 1.4); wash([...p,[1320,760],[-40,760]], ['#8c9b73','#748b66','#697c58'][i], 11+i*1.2, .32); });
const river = [[718,486],[689,514],[735,533],[688,558],[606,580],[589,604],[663,635],[642,670],[564,720],[427,720],[541,666],[547,644],[506,616],[533,579],[636,545],[678,530],[650,511]];
line(river, 12, 2.2, 1.1, '#536b69', .65); wash(river, '#6595a0', 14, .48);
// Small firs, ink trunks and individually drawn branches.
for(let i=0;i<58;i++) {
 const x=random()*1280, y=482+random()*220, h=16+(y-460)*.16+random()*19;
 if(x>440&&x<790) continue;
 const start=11+random()*4;
 const silhouette=[[x,y-h],[x-h*.27,y-h*.52],[x-h*.12,y-h*.54],[x-h*.4,y-h*.23],[x-h*.18,y-h*.25],[x-h*.5,y],[x+h*.5,y],[x+h*.18,y-h*.25],[x+h*.4,y-h*.23],[x+h*.12,y-h*.54],[x+h*.27,y-h*.52],[x,y-h]];
 line(silhouette,start,.8,.85); wash(silhouette,'#3d6554',start+.7,.5);
 line([[x,y-h],[x,y+5]],start,.8,.75);
}
// Distant settlement and a winding trail provide the last little discoveries.
for(let i=0;i<7;i++) {
 const x=934+i*19, y=484+Math.sin(i)*5, h=13+random()*9;
 const p=[[x,y],[x,y-h],[x+7,y-h-8],[x+15,y-h],[x+15,y],[x,y]];
 line(p,14+i*.18,1,1);wash(p,'#b78a68',15+i*.18,.5);
 line([[x,y-h],[x+15,y-h]],15+i*.18,.5,.7);
}
for(let i=0;i<7;i++) { const x=160+i*25,y=189+Math.sin(i*1.8)*20; line([[x-6,y+3],[x,y],[x+5,y+3],[x+10,y]],13+i*.2,.6,.9); }
const flecks=Array.from({length:1700},()=>({x:random()*W,y:random()*H,r:.2+random()*.65,o:.025+random()*.07}));
function svg(t) {
 const fade = t > 18.2 ? 1-ease((t-18.2)/1.8) : ease(t/.4);
 return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="1280" height="720" fill="#f1dfbe"/><g opacity="${fade}">${blooms.filter(b => t > b.start).map(b=>{const a=ease((t-b.start)/1.5);return `<polygon points="${b.points}" fill="${b.colour}" opacity="${b.opacity*a}" transform="translate(${b.x} ${b.y}) scale(${.2+.8*a})"/>`;}).join('')}${washes.filter(w => t > w.start).map(w=>`<polygon points="${w.points}" fill="${w.colour}" opacity="${w.opacity*ease((t-w.start)/1.8)}"/>`).join('')}${lines.filter(l => t > l.start).map(l=>`<polyline points="${l.points}" fill="none" stroke="${l.colour}" stroke-width="${l.width}" opacity="${l.opacity}" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="${l.length}" stroke-dashoffset="${l.length*(1-ease((t-l.start)/l.duration))}"/>`).join('')}</g><path d="${flecks.map(f=>`M${f.x.toFixed(1)} ${f.y.toFixed(1)}h.6`).join(' ')}" stroke="#624e32" stroke-width=".6" opacity=".08"/></svg>`;
}
if (process.argv.includes('--still')) {
 await sharp(Buffer.from(svg(17))).jpeg({quality:90}).toFile('packages/web/public/video/world-drawn-poster.jpg');
 process.exit(0);
}
const output = 'packages/web/public/video/world-drawn-part-1-preview.mp4';
const frames = '/tmp/co-gm-world-intro-frames-v3';
await mkdir(frames, {recursive:true});
for(let frame=0;frame<FPS*SECONDS;frame++) {
 await sharp(Buffer.from(svg(frame/FPS))).jpeg({quality:94}).toFile(`${frames}/${String(frame).padStart(4,'0')}.jpg`);
 if(frame%24===0) console.log(`Rendered ${frame/FPS}s / ${SECONDS}s`);
}
const ffmpeg = spawn('ffmpeg',['-y','-framerate',String(FPS),'-i',`${frames}/%04d.jpg`,'-an','-c:v','libx264','-threads','2','-preset','medium','-crf','22','-pix_fmt','yuv420p','-movflags','+faststart',output],{stdio:['ignore','ignore','inherit']});
const [code]=await once(ffmpeg,'close');
if(code!==0) throw new Error(`ffmpeg exited ${code}`);
await sharp(Buffer.from(svg(17))).jpeg({quality:90}).toFile('packages/web/public/video/world-drawn-poster.jpg');
await writeFile('packages/web/public/video/preview.html',`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>A world drawn — Part 1</title><style>body{margin:0;background:#f1dfbe}video{width:100vw;height:100dvh;object-fit:contain;display:block}</style></head><body><video src="world-drawn-part-1-preview.mp4" poster="world-drawn-poster.jpg" autoplay muted loop playsinline controls></video></body></html>`);
console.log(output);
