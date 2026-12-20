// Собирает web/ в две копии:
//  - app/src/main/assets/  — для Android-приложения (WebView);
//  - docs/                 — веб-версия на GitHub Pages: ставится на iPhone через Safari, работает без интернета.
const fs=require('fs'), path=require('path'), crypto=require('crypto');
const postcss=require('postcss'), cp=require('postcss-custom-properties');
const root=path.resolve(__dirname,'..');
const FONTS=[['manrope',['400','600','700']],['jetbrains-mono',['500','700']],['yeseva-one',['400']]];
const fontFiles=[]; for(const [f,ws] of FONTS) for(const w of ws) for(const sub of ['cyrillic','latin']) fontFiles.push([f,`${f}-${sub}-${w}-normal.woff2`]);

function page(css, js, body, extraHead){ return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Садхана</title>
${extraHead}<style>
${css}</style>
</head>
<body>
${body}
<script>
${js}
</script>
</body>
</html>
`; }

const WEB_HEAD=`<meta name="description" content="Дневник садханы: подъём и отбой, джапа, чтение, свои практики. Работает без интернета.">
<meta name="theme-color" content="#eef1f5" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#11141d" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Садхана">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<link rel="icon" type="image/png" sizes="192x192" href="icons/icon-192.png">
<link rel="manifest" href="manifest.webmanifest">
`;

function copyFonts(out){
  fs.mkdirSync(path.join(out,'fonts'),{recursive:true});
  for(const [f,n] of fontFiles) fs.copyFileSync(path.join(__dirname,'node_modules/@fontsource',f,'files',n), path.join(out,'fonts',n));
}

(async()=>{
  const css=(await postcss([cp({preserve:true})]).process(fs.readFileSync(path.join(root,'web/style.css'),'utf8'),{from:undefined})).css;
  const js=fs.readFileSync(path.join(root,'web/thoughts.js'),'utf8')+'\n'+fs.readFileSync(path.join(root,'web/app.js'),'utf8'); // уже ES5
  const body=fs.readFileSync(path.join(root,'web/body.html'),'utf8');

  // Android
  const apk=path.join(root,'app/src/main/assets');
  fs.mkdirSync(apk,{recursive:true});
  fs.writeFileSync(path.join(apk,'index.html'), page(css,js,body,''));
  copyFonts(apk);

  // Веб-версия (GitHub Pages)
  const docs=path.join(root,'docs');
  fs.mkdirSync(path.join(docs,'icons'),{recursive:true});
  const html=page(css,js,body,WEB_HEAD);
  fs.writeFileSync(path.join(docs,'index.html'), html);
  copyFonts(docs);
  for(const f of fs.readdirSync(path.join(root,'web/icons'))) fs.copyFileSync(path.join(root,'web/icons',f), path.join(docs,'icons',f));
  fs.writeFileSync(path.join(docs,'manifest.webmanifest'), JSON.stringify({
    name:'Садхана', short_name:'Садхана', description:'Дневник садханы',
    lang:'ru', start_url:'./', scope:'./', display:'standalone',
    background_color:'#eef1f5', theme_color:'#eef1f5',
    icons:[
      {src:'icons/icon-192.png', sizes:'192x192', type:'image/png'},
      {src:'icons/icon-512.png', sizes:'512x512', type:'image/png'},
      {src:'icons/icon-maskable-512.png', sizes:'512x512', type:'image/png', purpose:'maskable'}
    ]
  },null,1));
  fs.writeFileSync(path.join(docs,'.nojekyll'),'');
  // Офлайн: service worker хранит все файлы; новая версия страницы меняет имя кэша.
  const files=['./','index.html','manifest.webmanifest', ...fontFiles.map(([,n])=>'fonts/'+n), ...fs.readdirSync(path.join(docs,'icons')).map(f=>'icons/'+f)];
  const ver=crypto.createHash('sha1').update(html).digest('hex').slice(0,10);
  fs.writeFileSync(path.join(docs,'sw.js'), `// Садхана: работа без интернета. Версия ${ver}
const CACHE='sadhana-${ver}';
const FILES=${JSON.stringify(files)};
self.addEventListener('install', e=>{ e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())); });
self.addEventListener('activate', e=>{ e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())); });
self.addEventListener('fetch', e=>{
  if(e.request.method!=='GET') return;
  // сначала из кэша (мгновенно и без интернета); страницу при наличии сети обновляем в фоне
  e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(hit=>{
    const net=fetch(e.request).then(r=>{ if(r && r.ok && new URL(e.request.url).origin===location.origin){ const copy=r.clone(); caches.open(CACHE).then(c=>c.put(e.request,copy)); } return r; }).catch(()=>hit);
    return hit || net;
  }));
});
`);
  console.log('ok', ver);
})();
