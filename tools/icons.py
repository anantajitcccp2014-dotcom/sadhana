# Рисует иконку (восход над горизонтом) для Android и веб-версии. Запуск: python3 tools/icons.py
import math, os
from playwright.sync_api import sync_playwright
root=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rays=''.join(f'<line x1="{54+21*math.cos(a):.2f}" y1="{62+21*math.sin(a):.2f}" x2="{54+27*math.cos(a):.2f}" y2="{62+27*math.sin(a):.2f}"/>' for a in [math.radians(d) for d in (-162,-126,-90,-54,-18)])
art=f'''<defs><clipPath id="up"><rect x="0" y="0" width="108" height="62"/></clipPath></defs>
<circle cx="54" cy="62" r="15" fill="#F0A04A" clip-path="url(#up)"/>
<g stroke="#F0A04A" stroke-width="3.2" stroke-linecap="round">{rays}</g>
<line x1="28" y1="63.5" x2="80" y2="63.5" stroke="#F1EDE4" stroke-width="3.2" stroke-linecap="round"/>
<g stroke="#A5B1F0" stroke-width="2.6" stroke-linecap="round"><line x1="40" y1="71" x2="68" y2="71"/><line x1="47" y1="78" x2="61" y2="78"/></g>'''
BG='#2E3A70'
fg=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108">{art}</svg>'
legacy=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72"><rect x="20" y="20" width="68" height="68" rx="15" fill="{BG}"/>{art}</svg>'
square=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72"><rect x="0" y="0" width="108" height="108" fill="{BG}"/>{art}</svg>'
maskable=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108"><rect width="108" height="108" fill="{BG}"/>{art}</svg>'
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page()
    def shot(svg,px,path):
        pg.set_viewport_size({'width':px,'height':px})
        pg.set_content('<html><body style="margin:0;background:transparent">'+svg.replace('<svg ',f'<svg width="{px}" height="{px}" ',1)+'</body></html>')
        os.makedirs(os.path.dirname(path),exist_ok=True)
        pg.screenshot(path=path,omit_background=True,clip={'x':0,'y':0,'width':px,'height':px})
    res=os.path.join(root,'app/src/main/res')
    for d,f in {'mdpi':1,'hdpi':1.5,'xhdpi':2,'xxhdpi':3,'xxxhdpi':4}.items():
        shot(legacy,int(48*f),f'{res}/mipmap-{d}/ic_launcher.png')
        shot(fg,int(108*f),f'{res}/mipmap-{d}/ic_launcher_fg.png')
    web=os.path.join(root,'web/icons')
    shot(square,180,f'{web}/apple-touch-icon.png')   # iPhone сам скругляет углы
    shot(square,192,f'{web}/icon-192.png'); shot(square,512,f'{web}/icon-512.png')
    shot(maskable,512,f'{web}/icon-maskable-512.png')
    b.close()
