"""Makes the app's QR code (build 199, «Del Varde»): prints the SVG path for APP_QR in index.html.

The app draws no QR codes itself: the address is fixed, so the code is made once here and pasted in.
Run again when the address changes (the final name):  pip install segno;  python tools/make-qr.py https://<new address>/
Then replace the APP_QR line in index.html, raise the build and update the CSP hash (npm run csp).
"""
import sys
import segno

url = sys.argv[1] if len(sys.argv) > 1 else 'https://uldahl-init.github.io/varde/'
q = segno.make(url, error='m')
m = [list(r) for r in q.matrix]
n = len(m)
d = []
for y, row in enumerate(m):              # one horizontal run of dark modules per path segment, with a 2-module quiet zone
    x = 0
    while x < n:
        if row[x]:
            s = x
            while x < n and row[x]:
                x += 1
            d.append(f'M{s + 2} {y + 2}h{x - s}v1h-{x - s}z')
        else:
            x += 1
print(f"const APP_QR = {{size:{n + 4}, d:'{''.join(d)}'}};   // tools/make-qr.py {url}")
